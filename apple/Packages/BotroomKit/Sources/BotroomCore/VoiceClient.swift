import BotroomContract
import Foundation

public struct ReadAloudSettings: Sendable {
  public let engine: String
  public let speed: Double
  public let maxCharacters: Int
  public var autoRead = false
}

public struct PreparedNarration: Equatable, Sendable {
  public let text: String
  public let mode: String
  public let specialBlocks: Int

  public init(text: String, mode: String, specialBlocks: Int) {
    self.text = text
    self.mode = mode
    self.specialBlocks = specialBlocks
  }
}

public enum ReadAloudAudio: Sendable { case audio(Data), device(reason: String?) }
public enum ReadAloudFailure: Error, Sendable { case signedOut, failed(String) }

struct TranscriptionFailure: Equatable, Sendable {
  let message: String
  let keep: Bool
  var action: DictationNotice.Action? = nil
  var code: String? = nil
}

enum TranscriptionResult: Equatable, Sendable { case words(String), signedOut, failed(TranscriptionFailure) }

public struct VoiceClient: Sendable {
  private let http: any HTTPClient
  public init(http: any HTTPClient = URLSessionHTTPClient()) { self.http = http }

  public func settings(_ address: BotroomAddress, cookie: String) async throws(ReadAloudFailure) -> ReadAloudSettings {
    let result = try await send(request(address, cookie: cookie, path: "/api/v1/voice"))
    let data = try envelope(result)
    guard let voice = try? JSONDecoder().decode(Components.Schemas.VoiceEnvelope.self, from: data).data else {
      throw .failed("Could not read your voice settings. Try again.")
    }
    guard voice.speed.isFinite, voice.limits.maxSpeakChars.isFinite, voice.limits.maxSpeakChars >= 1 else {
      throw .failed("Could not read your voice settings. Try again.")
    }
    return .init(engine: voice.ttsEngine, speed: voice.speed, maxCharacters: Int(min(1800, voice.limits.maxSpeakChars)), autoRead: voice.autoRead)
  }

  public func speak(_ text: String, address: BotroomAddress, cookie: String, context: String, chatId: String?, provider: String? = nil, voice: String? = nil) async throws(ReadAloudFailure) -> ReadAloudAudio {
    let chat = chatId.map { "?chat=\(CommandClient.part($0))" } ?? ""
    var request = request(address, cookie: cookie, path: "/api/v1/voice/speak\(chat)")
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(context, forHTTPHeaderField: "X-Botroom-Context")
    var payload: [String: String] = ["text": text]
    if let provider { payload["provider"] = provider }
    if let voice, !voice.isEmpty { payload["voice"] = voice }
    request.httpBody = try? JSONEncoder().encode(payload)
    let result = try await send(request)
    let type = result.headers.first { $0.key.lowercased() == "content-type" }?.value.lowercased() ?? ""
    if (200..<300).contains(result.status), type.hasPrefix("audio/"), !result.body.isEmpty { return .audio(result.body) }
    let data = try envelope(result)
    if let fallback = try? JSONDecoder().decode(Components.Schemas.BrowserVoiceEnvelope.self, from: data).data, fallback.browser {
      return .device(reason: fallback.reason)
    }
    throw .failed("Botroom did not return audio. Try again.")
  }

  public func prepare(_ text: String, address: BotroomAddress, cookie: String, context: String, chatId: String?, mode: String = "full") async throws(ReadAloudFailure) -> PreparedNarration {
    let chat = chatId.map { "?chat=\(CommandClient.part($0))" } ?? ""
    var request = request(address, cookie: cookie, path: "/api/v1/voice/prepare\(chat)")
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(context, forHTTPHeaderField: "X-Botroom-Context")
    request.httpBody = try? JSONEncoder().encode(["text": text, "mode": mode])
    let result = try await send(request)
    let data = try envelope(result)
    guard let prepared = try? JSONDecoder().decode(Components.Schemas.VoicePreparedEnvelope.self, from: data).data else {
      throw .failed("Could not prepare narration for that message.")
    }
    return PreparedNarration(text: prepared.text, mode: prepared.mode, specialBlocks: Int(prepared.specialBlocks))
  }

  func transcribe(_ clip: DictationClip, address: BotroomAddress, cookie: String, context: String, chatId: String?, provider: String? = nil) async -> TranscriptionResult {
    let scope = [chatId.map { "chat=\(CommandClient.part($0))" }, provider.map { "provider=\(CommandClient.part($0))" }].compactMap { $0 }.joined(separator: "&")
    var request = request(address, cookie: cookie, path: "/api/v1/voice/transcribe\(scope.isEmpty ? "" : "?\(scope)")")
    request.httpMethod = "POST"
    request.timeoutInterval = Self.transcriptionTimeout
    request.setValue(DictationClip.type, forHTTPHeaderField: "Content-Type")
    request.setValue(context, forHTTPHeaderField: "X-Botroom-Context")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.httpBody = clip.data
    guard let result = try? await http.send(request) else {
      return .failed(.init(message: "Can’t reach Botroom.", keep: true))
    }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      guard let transcript = try? JSONDecoder().decode(Components.Schemas.VoiceTranscriptEnvelope.self, from: data).data else {
        return .failed(.init(message: Self.unreadable, keep: true))
      }
      return .words(transcript.text)
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      let reason = (try? JSONDecoder().decode(Components.Schemas.ErrorEnvelope.self, from: result.body))?.error.reason ?? code
      return .failed(.init(message: message, keep: code != "invalid_input" || reason == "timeout", action: Self.action(reason), code: reason))
    default:
      let unreadable = (200..<300).contains(result.status)
      return .failed(.init(message: unreadable ? Self.unreadable : ServerReply.serverFault, keep: true))
    }
  }

  private static let unreadable = "Botroom’s answer couldn’t be read."
  private static let transcriptionTimeout: TimeInterval = 150

  private static func action(_ reason: String) -> DictationNotice.Action? {
    switch reason {
    case "cap_reached": .usage
    case "missing_key", "bad_key": .voiceSettings
    default: nil
    }
  }

  private func send(_ request: URLRequest) async throws(ReadAloudFailure) -> HTTPResult {
    do { return try await http.send(request) } catch { throw .failed("Could not connect to Botroom. Try again.") }
  }

  private func envelope(_ result: HTTPResult) throws(ReadAloudFailure) -> Data {
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data): return data
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { throw .signedOut }
      throw .failed(message)
    default: throw .failed("Could not read Botroom's response. Try again.")
    }
  }

  private func request(_ address: BotroomAddress, cookie: String, path: String) -> URLRequest {
    var request = URLRequest(url: address.url(path))
    request.setValue("application/json, audio/*", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    return request
  }
}

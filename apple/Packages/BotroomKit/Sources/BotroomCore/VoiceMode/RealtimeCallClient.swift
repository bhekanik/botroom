import AVFoundation
import Foundation

protocol RealtimeCallTransport: AnyObject, Sendable {
  func start()
  func sendMicBuffer(_ buffer: AVAudioPCMBuffer) -> Double
  func setMuted(_ on: Bool)
  func commit()
  func bargeIn()
  func close()
}

final class RealtimeCallClient: RealtimeCallTransport, @unchecked Sendable {
  struct Handlers: Sendable {
    let onReady: @Sendable (String, String, String, Double) -> Void
    let onPhase: @Sendable (VoicePhase) -> Void
    let onAudio: @Sendable (Data, Double) -> Void
    let onAudioClear: @Sendable () -> Void
    let onUserTranscript: @Sendable (String, Bool) -> Void
    let onAssistantTranscript: @Sendable (String, Bool) -> Void
    let onToolStatus: @Sendable (String?) -> Void
    let onCallEnd: @Sendable (String?) -> Void
    let onError: @Sendable (String, Bool) -> Void
    let onClosed: @Sendable (String?) -> Void
  }

  private let lock = NSLock()
  private let session: URLSession
  private let task: URLSessionWebSocketTask
  private let handlers: Handlers
  private let targetFormat: AVAudioFormat
  private var inputConverter: AVAudioConverter?
  private var inputSourceRate: Double = 0
  private var inputSourceChannels: AVAudioChannelCount = 0
  private var outputSampleRate: Double = 24_000
  private var muted = false
  private var closed = false
  private var reader: Task<Void, Never>?

  init?(address: BotroomAddress, cookie: String, chatId: String, handlers: Handlers) {
    var components = URLComponents(url: address.url("/api/v1/voice/realtime/ws"), resolvingAgainstBaseURL: false)
    let isHTTPS = (components?.scheme ?? "https").lowercased() == "https"
    components?.scheme = isHTTPS ? "wss" : "ws"
    components?.queryItems = [URLQueryItem(name: "chatId", value: chatId)]
    guard let url = components?.url,
          let pcm16 = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true) else {
      return nil
    }
    var request = URLRequest(url: url)
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue(AppUserAgent.value, forHTTPHeaderField: "User-Agent")

    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.httpCookieAcceptPolicy = .never
    let session = URLSession(configuration: config)
    self.session = session
    self.task = session.webSocketTask(with: request)
    self.handlers = handlers
    self.targetFormat = pcm16
  }

  func start() {
    task.resume()
    sendControl(["type": "hello", "inputSampleRate": 16_000])
    reader = Task { [weak self] in
      await self?.readLoop()
    }
  }

  func sendMicBuffer(_ buffer: AVAudioPCMBuffer) -> Double {
    let isMutedOrClosed = lock.withLock { muted || closed }
    guard !isMutedOrClosed, buffer.frameLength > 0 else { return 0 }

    let level = Self.rmsLevel(buffer)
    guard let pcm = convertTo16kPCM16(buffer), !pcm.isEmpty else { return level }
    task.send(.data(pcm)) { _ in }
    return level
  }

  func setMuted(_ on: Bool) {
    lock.withLock { muted = on }
    sendControl(["type": "mute", "muted": on])
  }

  func commit() {
    sendControl(["type": "commit"])
  }

  func bargeIn() {
    sendControl(["type": "barge_in"])
  }

  func close() {
    let shouldClose = lock.withLock { () -> Bool in
      if closed { return false }
      closed = true
      return true
    }
    guard shouldClose else { return }
    sendControl(["type": "end"])
    reader?.cancel()
    reader = nil
    task.cancel(with: .normalClosure, reason: nil)
    session.invalidateAndCancel()
  }

  private func sendControl(_ payload: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let text = String(data: data, encoding: .utf8) else { return }
    task.send(.string(text)) { _ in }
  }

  private func readLoop() async {
    while !Task.isCancelled {
      do {
        let message = try await task.receive()
        switch message {
        case .data(let pcm):
          let rate = lock.withLock { outputSampleRate }
          handlers.onAudio(pcm, rate)
        case .string(let text):
          handleTextMessage(text)
        @unknown default:
          break
        }
      } catch {
        let alreadyClosed = lock.withLock { () -> Bool in
          if closed { return true }
          closed = true
          return false
        }
        if !alreadyClosed {
          session.invalidateAndCancel()
          handlers.onClosed(nil)
        }
        return
      }
    }
  }

  private func handleTextMessage(_ text: String) {
    guard let data = text.data(using: .utf8),
          let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let type = obj["type"] as? String else { return }

    switch type {
    case "session.ready":
      let engine = obj["engine"] as? String ?? "realtime"
      let model = obj["model"] as? String ?? ""
      let voice = obj["voice"] as? String ?? ""
      let outRate = (obj["outputSampleRate"] as? NSNumber)?.doubleValue ?? 24_000
      lock.withLock { outputSampleRate = outRate >= 8000 ? outRate : 24_000 }
      handlers.onReady(engine, model, voice, outRate)
    case "phase":
      if let raw = obj["phase"] as? String {
        switch raw {
        case "listening": handlers.onPhase(.listening)
        case "thinking": handlers.onPhase(.thinking)
        case "speaking": handlers.onPhase(.speaking)
        default: break
        }
      }
    case "audio.clear":
      handlers.onAudioClear()
    case "transcript.user":
      if let words = obj["text"] as? String {
        handlers.onUserTranscript(words, obj["final"] as? Bool ?? false)
      }
    case "transcript.assistant":
      if let words = obj["text"] as? String {
        handlers.onAssistantTranscript(words, obj["final"] as? Bool ?? false)
      }
    case "tool.status":
      handlers.onToolStatus(obj["label"] as? String)
    case "call.end":
      handlers.onCallEnd(obj["reason"] as? String)
    case "error":
      let message = obj["message"] as? String ?? "Live voice error."
      let fatal = obj["fatal"] as? Bool ?? false
      handlers.onError(message, fatal)
    default:
      break
    }
  }

  private func convertTo16kPCM16(_ buffer: AVAudioPCMBuffer) -> Data? {
    let sourceFormat = buffer.format
    let converter: AVAudioConverter? = lock.withLock {
      if inputConverter == nil || inputSourceRate != sourceFormat.sampleRate || inputSourceChannels != sourceFormat.channelCount {
        inputConverter = AVAudioConverter(from: sourceFormat, to: targetFormat)
        inputSourceRate = sourceFormat.sampleRate
        inputSourceChannels = sourceFormat.channelCount
      }
      return inputConverter
    }
    guard let converter else { return nil }
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * targetFormat.sampleRate / max(1, sourceFormat.sampleRate)) + 32
    guard let out = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return nil }
    nonisolated(unsafe) var pending: AVAudioPCMBuffer? = buffer
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      guard let next = pending else {
        status.pointee = .noDataNow
        return nil
      }
      pending = nil
      status.pointee = .haveData
      return next
    }
    guard error == nil, out.frameLength > 0, let channel = out.int16ChannelData?[0] else { return nil }
    return Data(bytes: channel, count: Int(out.frameLength) * 2)
  }

  private static func rmsLevel(_ buffer: AVAudioPCMBuffer) -> Double {
    let frames = Int(buffer.frameLength)
    guard frames > 0 else { return 0 }
    if let data = buffer.floatChannelData?[0] {
      var sum: Double = 0
      for i in 0..<frames {
        let s = Double(data[i])
        sum += s * s
      }
      return min(1, sqrt(sum / Double(frames)) * 4.5)
    }
    return 0
  }
}

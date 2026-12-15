import Foundation
import Observation

public enum OutputRead<Value: Equatable & Sendable>: Equatable, Sendable {
  case value(Value), dropped
  case failed(String)
}

public struct OpenedFile: Equatable, Sendable {
  public let name: String
  public let data: Data
  public init(name: String, data: Data) { self.name = name; self.data = data }
}

@MainActor
public final class BotOutputs {
  static let pageFailed = "Couldn’t open this page. Try again."
  static let cardFailed = "Couldn’t open this card. Try again."
  static let sourceFailed = "Couldn’t read this card. Try again."
  static let fileFailed = "Couldn’t open this file. Try again."

  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let folder = FileManager.default.temporaryDirectory.appending(path: "botroom-opened-\(UUID().uuidString)", directoryHint: .isDirectory)
  private var generation = 0
  private var cards: [CardRead: SealedDocument] = [:]
  private var cardHeights: [CardKey: Double] = [:]

  public struct CardKey: Hashable, Sendable {
    let chatId: String
    let callId: String
    public init(chatId: String, callId: String) { self.chatId = chatId; self.callId = callId }
  }

  private struct CardRead: Hashable { let key: CardKey; let dark: Bool; let accent: String? }

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address; self.cookie = cookie; self.http = http; self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
  }

  public var app: URL { address.origin }

  func endSession() {
    generation &+= 1
    cards = [:]
    cardHeights = [:]
    try? FileManager.default.removeItem(at: folder)
  }

  public func write(_ file: OpenedFile) throws -> URL {
    let place = folder.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
    let url = place.appending(path: Self.safeName(file.name))
    try file.data.write(to: url, options: [.atomic, .completeFileProtection])
    return url
  }

  public func page(_ pageId: String) async -> OutputRead<PageOpening> {
    guard Self.isPage(pageId) else { return .failed(Self.pageFailed) }
    let started = generation
    guard let result = await get("/api/pages/open?page=\(pageId)", accept: "text/html") else { return still(started, .failed(PreferenceRequest.unreachable)) }
    guard started == generation, isCurrent() else { return .dropped }
    guard (300..<400).contains(result.status), let next = Self.header("Location", result).flatMap({ URL(string: $0, relativeTo: address.origin)?.absoluteURL }) else {
      return refusal(result, Self.pageFailed)
    }
    let sameOrigin = SealedRules.origin(next) == SealedRules.origin(address.origin)
    if sameOrigin, next.path == "/sign-in" { onSignedOut(); return .dropped }
    if sameOrigin { return next.path == "/p/\(pageId)/" || next.path == "/p/\(pageId)" ? await pathPage(pageId, started) : .failed(Self.pageFailed) }
    guard next.scheme?.lowercased() == address.origin.scheme?.lowercased(), next.user() == nil, next.password() == nil,
          ["/_open", "/", ""].contains(next.path) else { return .failed(Self.pageFailed) }
    return .value(.shell(next))
  }

  public func cardHeight(_ key: CardKey) -> Double? { cardHeights[key] }
  public func remember(height: Double, for key: CardKey) { cardHeights[key] = height }

  public func card(chatId: String, callId: String, dark: Bool, accent: String?) async -> OutputRead<SealedDocument> {
    let read = CardRead(key: CardKey(chatId: chatId, callId: callId), dark: dark, accent: accent)
    if let held = cards[read], isCurrent() { return .value(held) }
    let started = generation
    var query = URLComponents()
    query.queryItems = [URLQueryItem(name: "call", value: callId), URLQueryItem(name: "theme", value: dark ? "dark" : "light")]
      + (accent.map { [URLQueryItem(name: "accent", value: $0)] } ?? [])
    let encoded = (query.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
    guard let result = await get("/api/v1/chats/\(CommandClient.part(chatId))/html-card?\(encoded)", accept: "text/html") else {
      return still(started, .failed(PreferenceRequest.unreachable))
    }
    guard started == generation, isCurrent() else { return .dropped }
    guard result.status == 200 else { return refusal(result, Self.cardFailed) }
    guard let document = SealedDocument(html: result.body, policy: Self.header("Content-Security-Policy", result)) else { return .failed(Self.cardFailed) }
    cards[read] = document
    return .value(document)
  }

  public func cardSource(chatId: String, entryId: String, callId: String) async -> OutputRead<CardSource> {
    let started = generation
    var query = URLComponents()
    query.queryItems = [URLQueryItem(name: "view", value: TranscriptView.nerd.rawValue), URLQueryItem(name: "entry", value: entryId), URLQueryItem(name: "limit", value: "20")]
    let encoded = (query.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
    guard let result = await get("/api/v1/chats/\(CommandClient.part(chatId))/transcript?\(encoded)", accept: "application/json") else {
      return still(started, .failed(PreferenceRequest.unreachable))
    }
    guard started == generation, isCurrent() else { return .dropped }
    guard result.status == 200 else { return refusal(result, Self.sourceFailed) }
    return CardSource.decode(result.body, callId: callId).map { .value($0) } ?? .failed(Self.sourceFailed)
  }

  public func file(_ artifactId: String, named name: String) async -> OutputRead<OpenedFile> {
    let started = generation
    guard let result = await get("/api/v1/resources/artifact:\(CommandClient.part(artifactId))/content", accept: "*/*", timeout: 120) else {
      return still(started, .failed(PreferenceRequest.unreachable))
    }
    guard started == generation, isCurrent() else { return .dropped }
    guard result.status == 200 else { return refusal(result, Self.fileFailed) }
    return .value(OpenedFile(name: Self.safeName(name), data: result.body))
  }

  private func pathPage(_ pageId: String, _ started: Int) async -> OutputRead<PageOpening> {
    guard let result = await get("/p/\(pageId)/", accept: "text/html") else { return still(started, .failed(PreferenceRequest.unreachable)) }
    guard started == generation, isCurrent() else { return .dropped }
    let text = String(decoding: result.body, as: UTF8.self)
    guard result.status == 200 else {
      return .failed(text.firstMatch(of: /<main><p>([^<]{1,300})<\/p><\/main>/).map { String($0.1) } ?? Self.pageFailed)
    }
    struct Shell: Decodable { let title: String; let frame: String; let scriptsOff: Bool }
    guard let json = text.firstMatch(of: /<script type="application\/json" id="d">(.*?)<\/script>/.dotMatchesNewlines())?.1,
          let shell = try? JSONDecoder().decode(Shell.self, from: Data(json.utf8)),
          shell.frame.wholeMatch(of: /\/p\/[a-f0-9]{32}\/_c\/[A-Za-z0-9_\-]{20,100}\/index\.html/) != nil, shell.frame.hasPrefix("/p/\(pageId)/_c/"),
          let url = URL(string: address.originHeader + shell.frame) else { return .failed(Self.pageFailed) }
    return .value(.content(url, title: shell.title, scripts: !shell.scriptsOff))
  }

  private func get(_ path: String, accept: String, timeout: TimeInterval = 30) async -> HTTPResult? {
    guard isCurrent(), let url = URL(string: address.originHeader + path) else { return nil }
    var request = URLRequest(url: url)
    request.setValue(accept, forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.timeoutInterval = timeout
    return try? await http.send(request)
  }

  private func still<Value>(_ started: Int, _ read: OutputRead<Value>) -> OutputRead<Value> { started == generation && isCurrent() ? read : .dropped }

  private func refusal<Value>(_ result: HTTPResult, _ fallback: String) -> OutputRead<Value> {
    if result.status == 401 { onSignedOut(); return .dropped }
    if case .botroomError(_, let code, let message) = ServerReply.v1(status: result.status, body: result.body) {
      if code == "auth_required" { onSignedOut(); return .dropped }
      return .failed(message)
    }
    return .failed((try? JSONDecoder().decode(PlainRefusal.self, from: result.body))?.error ?? fallback)
  }

  nonisolated static func isPage(_ id: String) -> Bool { id.wholeMatch(of: /[a-f0-9]{32}/) != nil }

  public nonisolated static func safeName(_ name: String) -> String {
    let flat = name.replacing(/[\/:\\\u{0}-\u{1f}]/, with: "-").trimmingCharacters(in: .whitespacesAndNewlines)
    let base = String(flat.drop { $0 == "." }.suffix(120))
    return base.isEmpty ? "file" : base
  }

  private nonisolated static func header(_ name: String, _ result: HTTPResult) -> String? {
    result.headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value
  }
}

private struct PlainRefusal: Decodable { let error: String }

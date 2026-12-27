import Foundation

public struct LiveTarget: Equatable, Hashable, Sendable {
  public enum Mode: String, Sendable { case watch, control }

  public let jobId: String
  public let mode: Mode
  public let owner: Bool
  public let needsYou: Bool

  init(jobId: String, mode: Mode, owner: Bool, needsYou: Bool) {
    self.jobId = jobId; self.mode = mode; self.owner = owner; self.needsYou = needsYou
  }

  init(_ job: CloudJob, mode: Mode) { self.init(jobId: job.id, mode: mode, owner: job.owner, needsYou: job.needsYou) }

  public func label(botName: String) -> String {
    switch mode {
    case .control: "You have control"
    case .watch: needsYou ? "Needs you at the keyboard" : "\(botName) is working · live"
    }
  }

  public func note(botName: String) -> String? {
    switch (mode, owner) {
    case (.watch, _): nil
    case (.control, true): "Click and type on the screen. Your input stays on this computer and isn’t sent to the model."
    case (.control, false): "\(botName) is waiting while you have control. Click and type on the screen—your input stays on this computer and isn’t sent to the model."
    }
  }
}

extension CloudComputer {
  public var live: LiveTarget? {
    if let leased { return leased.view ? LiveTarget(leased, mode: .control) : nil }
    guard let bots, bots.view else { return nil }
    return LiveTarget(bots, mode: bots.heldByYou ? .control : .watch)
  }
}

public enum LiveFrame: Equatable, Sendable {
  case text(String)
  case binary(Data)

  public var bytes: Int {
    switch self {
    case .text(let text): text.utf8.count
    case .binary(let data): data.count
    }
  }
}

public struct LiveRelay: Equatable, Sendable {
  public enum Step: Equatable, Sendable { case none, connect, send(LiveFrame), close(String?) }

  public static let maxMessageBytes = 8 * 1024 * 1024
  public static let maxPendingBytes = 64 * 1024 * 1024
  static let tooMuchInput = "The viewer sent too much input."
  static let fellBehind = "The viewer fell behind."

  public private(set) var connected = false
  public private(set) var pending = 0
  public private(set) var sending = 0

  public init() {}

  public mutating func page(_ body: Any?) -> Step {
    guard let row = body as? [String: Any], let type = row["type"] as? String else { return .none }
    switch type {
    case "connect":
      guard !connected else { return .none }
      connected = true; pending = 0; sending = 0
      return .connect
    case "received":
      if connected, let bytes = row["bytes"] as? Int, bytes >= 0, bytes <= pending { pending -= bytes }
      return .none
    case "close":
      return connected ? .close(nil) : .none
    case "text":
      guard connected, let text = row["data"] as? String else { return .none }
      return input(.text(text))
    case "binary":
      guard connected, let text = row["data"] as? String else { return .none }
      guard text.utf8.count <= (Self.maxMessageBytes + 2) / 3 * 4 else { return .close(Self.tooMuchInput) }
      guard let data = Data(base64Encoded: text) else { return .none }
      return input(.binary(data))
    default:
      return .none
    }
  }

  private mutating func input(_ frame: LiveFrame) -> Step {
    guard frame.bytes <= Self.maxMessageBytes, sending + frame.bytes <= Self.maxPendingBytes else { return .close(Self.tooMuchInput) }
    sending += frame.bytes
    return .send(frame)
  }

  public mutating func sent(_ bytes: Int) { sending = max(0, sending - bytes) }

  public mutating func arrived(_ frame: LiveFrame) -> Step {
    guard connected else { return .none }
    pending += frame.bytes
    return pending > Self.maxPendingBytes ? .close(Self.fellBehind) : .none
  }

  public mutating func ended() { connected = false; pending = 0; sending = 0 }
}

public struct LiveScreenAccess: Sendable {
  public enum Reply: Equatable, Sendable { case document(SealedDocument), refused(String), signedOut }

  public static let unreachable = "Couldn’t open the live screen. Try again."
  static let unsupported = "The computer sent an unsupported screen viewer."

  let access: PanelAccess
  public let chatId: String

  var documentPath: String { "/api/v1/chats/\(CommandClient.part(chatId))/bot-computer/view/app" }

  public func document() async -> Reply {
    var request = URLRequest(url: access.address.url(documentPath))
    request.setValue("text/html", forHTTPHeaderField: "Accept")
    request.setValue("\(access.address.sessionCookieName)=\(access.cookie)", forHTTPHeaderField: "Cookie")
    request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    guard let result = try? await access.http.send(request) else { return .refused(Self.unreachable) }
    return Self.reply(result)
  }

  static func reply(_ result: HTTPResult) -> Reply {
    let header = { (name: String) in result.headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value }
    if result.status == 200 {
      guard header("Content-Type")?.lowercased().hasPrefix("text/html") == true,
            let document = SealedDocument(html: result.body, policy: header("Content-Security-Policy")) else { return .refused(unsupported) }
      return .document(document)
    }
    if result.status == 401 { return .signedOut }
    if case .botroomError(_, let code, let message) = ServerReply.v1(status: result.status, body: result.body) {
      return code == "auth_required" ? .signedOut : .refused(message)
    }
    return .refused(unreachable)
  }

  public func socket(_ target: LiveTarget, take: Bool = false) -> URLRequest {
    var parts = URLComponents(url: access.address.url("/api/v1/chats/\(CommandClient.part(chatId))/bot-computer/view/ws"), resolvingAgainstBaseURL: false)!
    parts.scheme = parts.scheme == "https" ? "wss" : "ws"
    var items = [URLQueryItem(name: "jobId", value: target.jobId), URLQueryItem(name: "mode", value: target.mode.rawValue)]
    if take { items.append(URLQueryItem(name: "take", value: "1")) }
    parts.queryItems = items
    var request = URLRequest(url: parts.url!)
    request.setValue("\(access.address.sessionCookieName)=\(access.cookie)", forHTTPHeaderField: "Cookie")
    request.setValue(access.address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue(AppUserAgent.value, forHTTPHeaderField: "User-Agent")
    return request
  }

  public static func closing(code: Int, reason: String?, status: Int?) -> String? {
    if let status, status != 101 { return status == 401 ? nil : unreachable }
    if let reason, !reason.isEmpty, code != 1000 { return reason }
    return code == 1000 ? nil : unreachable
  }
}

extension BotComputerStore {
  public var liveAccess: LiveScreenAccess? { value?.chatId.map { LiveScreenAccess(access: access, chatId: $0) } }
  public func liveSignedOut() { onSignedOut() }
}

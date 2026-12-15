import BotroomContract
import Foundation

public struct FaceRecord: Codable, Hashable, Sendable {
  public let v: Int
  public let body: String
  public let color: String
  public let eyes: String
  public let eyeScale: Double

  public init(v: Int = 1, body: String, color: String, eyes: String, eyeScale: Double) {
    self.v = v
    self.body = body
    self.color = color
    self.eyes = eyes
    self.eyeScale = eyeScale
  }
}

public struct BotActivity: Codable, Hashable, Sendable {
  public let state: String
  public let label: String?
  public let since: Date?
  public let needsYou: Bool?
  public let needsYouCount: Int?
  public let chatId: String?
  public let with: String?
  public let target: String?
  public let summary: String?

  public init(state: String, label: String? = nil, since: Date? = nil, needsYou: Bool? = nil, needsYouCount: Int? = nil, chatId: String? = nil, with: String? = nil, target: String? = nil, summary: String? = nil) {
    self.state = state
    self.label = label
    self.since = since
    self.needsYou = needsYou
    self.needsYouCount = needsYouCount
    self.chatId = chatId
    self.with = with
    self.target = target
    self.summary = summary
  }

  enum CodingKeys: String, CodingKey { case state, label, since, needsYou, chatId, with, target, summary }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    state = try c.decode(String.self, forKey: .state)
    label = try? c.decodeIfPresent(String.self, forKey: .label)
    chatId = try? c.decodeIfPresent(String.self, forKey: .chatId)
    with = try? c.decodeIfPresent(String.self, forKey: .with)
    target = try? c.decodeIfPresent(String.self, forKey: .target)
    summary = try? c.decodeIfPresent(String.self, forKey: .summary)
    if let text = try? c.decodeIfPresent(String.self, forKey: .since) {
      since = Self.parseISO(text)
    } else if let ms = try? c.decodeIfPresent(Double.self, forKey: .since) {
      since = Date(timeIntervalSince1970: ms / 1000)
    } else {
      since = nil
    }
    if let flag = try? c.decodeIfPresent(Bool.self, forKey: .needsYou) {
      needsYou = flag
      needsYouCount = nil
    } else if let count = try? c.decodeIfPresent(Int.self, forKey: .needsYou) {
      needsYou = count > 0
      needsYouCount = count
    } else {
      needsYou = nil
      needsYouCount = nil
    }
  }

  public static func parseISO(_ text: String) -> Date? {
    let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    if let parsed = try? fractional.parse(text) { return parsed }
    return try? Date.ISO8601FormatStyle(includingFractionalSeconds: false).parse(text)
  }

  public static func formatISODate(_ date: Date) -> String {
    String(date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: false)).prefix(10))
  }
}

public enum RosterSignal: String, Codable, Hashable, Sendable {
  case reply, input, approval, failure
}

public struct RosterPlacement: Codable, Hashable, Sendable {
  public var pinned: Bool
  public var pinOrder: Int?
  public var revision: Int
  public var lastMessageAt: Date?
  public var lastMessageId: String?
  public var signal: RosterSignal?
  public var waiting: RosterWaiting?

  public init(pinned: Bool, pinOrder: Int? = nil, revision: Int, lastMessageAt: Date? = nil, lastMessageId: String? = nil, signal: RosterSignal? = nil,
              waiting: RosterWaiting? = nil) {
    self.pinned = pinned
    self.pinOrder = pinOrder
    self.revision = revision
    self.lastMessageAt = lastMessageAt
    self.lastMessageId = lastMessageId
    self.signal = signal
    self.waiting = waiting
  }

  enum CodingKeys: String, CodingKey { case pinned, pinOrder, revision, lastMessageAt, lastMessageId, signal, waiting }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    pinned = try c.decode(Bool.self, forKey: .pinned)
    revision = try c.decode(Int.self, forKey: .revision)
    pinOrder = try? c.decodeIfPresent(Int.self, forKey: .pinOrder)
    lastMessageAt = (try? c.decodeIfPresent(Double.self, forKey: .lastMessageAt)).flatMap { $0 }.map { Date(timeIntervalSince1970: $0 / 1000) }
    lastMessageId = try? c.decodeIfPresent(String.self, forKey: .lastMessageId)
    signal = (try? c.decodeIfPresent(String.self, forKey: .signal)).flatMap { $0 }.flatMap(RosterSignal.init(rawValue:))
    waiting = (try? c.decodeIfPresent(RosterWaiting.self, forKey: .waiting)).flatMap { $0 }
  }

  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(pinned, forKey: .pinned)
    try c.encode(revision, forKey: .revision)
    try c.encodeIfPresent(pinOrder, forKey: .pinOrder)
    try c.encodeIfPresent(lastMessageAt.map { ($0.timeIntervalSince1970 * 1000).rounded() }, forKey: .lastMessageAt)
    try c.encodeIfPresent(lastMessageId, forKey: .lastMessageId)
    try c.encodeIfPresent(signal, forKey: .signal)
    try c.encodeIfPresent(waiting, forKey: .waiting)
  }
}

public struct RosterBot: Identifiable, Hashable, Sendable {
  public let id: String
  public var name: String
  public var face: FaceRecord?
  public var activity: BotActivity?
  public var runId: String? = nil
  public var preview: String? = nil
  public var roster: RosterPlacement? = nil
  public var notificationsMuted: Bool? = nil
  public var callOnNeedsYou: Bool? = nil
  public var voice: String? = nil
  public var groupOnly = false

  public init(id: String, name: String, face: FaceRecord? = nil, activity: BotActivity? = nil) {
    self.id = id
    self.name = name
    self.face = face
    self.activity = activity
  }

  public var needsYou: Bool { activity?.needsYou == true || activity?.state == "needs-you" }
}

struct StateEnvelope: Decodable {
  struct Bot: Decodable {
    struct Access: Decodable { let groupOnly: Bool? }
    let id: String; let name: String; let face: FaceRecord?; let activity: BotActivity?; let roster: RosterPlacement?; let notificationsMuted: Bool?; let callOnNeedsYou: Bool?; let voice: String?; let access: Access?
    enum CodingKeys: String, CodingKey { case id, name, face, activity, roster, notificationsMuted, callOnNeedsYou, voice, access }
    init(from decoder: Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      id = try c.decode(String.self, forKey: .id)
      name = try c.decode(String.self, forKey: .name)
      face = try c.decodeIfPresent(FaceRecord.self, forKey: .face)
      activity = try c.decodeIfPresent(BotActivity.self, forKey: .activity)
      roster = try? c.decodeIfPresent(RosterPlacement.self, forKey: .roster)
      notificationsMuted = try? c.decodeIfPresent(Bool.self, forKey: .notificationsMuted)
      callOnNeedsYou = try? c.decodeIfPresent(Bool.self, forKey: .callOnNeedsYou)
      voice = try? c.decodeIfPresent(String.self, forKey: .voice)
      access = try? c.decodeIfPresent(Access.self, forKey: .access)
    }
  }
  struct Attention: Decodable { let count: Int? }
  typealias Chat = RunChat
  struct Settings: Decodable {
    let timezone: String?
    let callsOn: Bool?
    enum CodingKeys: String, CodingKey { case timezone, callsOn }
    init(from decoder: Decoder) {
      let fields = try? decoder.container(keyedBy: CodingKeys.self)
      timezone = try? fields?.decode(String.self, forKey: .timezone)
      callsOn = try? fields?.decodeIfPresent(Bool.self, forKey: .callsOn)
    }
  }
  struct Body: Decodable { let bots: [Bot]; let attention: Attention?; let chats: [Chat]?; let activityPosition: Meta?; let settings: Settings?; let botComputers: [String: BotComputerStatus]? }
  struct Meta: Decodable { let epoch: String?; let cursor: String? }
  let data: Body
  let meta: Meta?
}

public struct RosterSnapshot: Sendable, Equatable {
  public let bots: [RosterBot]
  public let attentionCount: Int?
  public let position: String?
  public var chatIds: [String: String] = [:]
  public var chats: [RunChat] = []
  public var timeZone: TimeZone? = nil
  public var callsOn: Bool = false
  public var attention: AttentionSnapshot? = nil
  public var botComputers: [String: BotComputerStatus] = [:]
}

public enum RosterRead: Sendable, Equatable {
  case snapshot(RosterSnapshot)
  case signedOut, notBotroom, offline, unreachable
}

public struct RosterClient: Sendable {
  let http: HTTPClient
  public init(http: HTTPClient = URLSessionHTTPClient()) { self.http = http }

  public func read(_ address: BotroomAddress, cookie: String) async -> RosterRead {
    var request = URLRequest(url: address.url("/api/v1/state"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    var attentionRequest = request
    attentionRequest.url = address.url("/api/v1/attention")
    let wanted = attentionRequest
    async let attentionReply = try? http.send(wanted)
    let result: HTTPResult
    do { result = try await http.send(request) } catch .offline { return .offline } catch { return .unreachable }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let body):
      let attention = await Self.attention(attentionReply)
      guard let envelope = try? JSONDecoder().decode(StateEnvelope.self, from: body) else { return .notBotroom }
      let position = zip(envelope.data.activityPosition?.epoch, envelope.data.activityPosition?.cursor).map { "\($0):\($1)" }
      var chatIds: [String: String] = [:]
      let chats = envelope.data.chats ?? []
      let desks = chats.contains { $0.kind != nil } ? chats.filter { $0.kind == "desk" } : chats
      for chat in desks where chat.archived != true { chatIds[chat.botId] = chat.id }
      let bots = envelope.data.bots.map { value in
        var bot = RosterBot(id: value.id, name: value.name, face: value.face, activity: value.activity)
        bot.preview = envelope.data.chats?.first { $0.id == chatIds[bot.id] }?.preview
        bot.roster = value.roster
        bot.notificationsMuted = value.notificationsMuted
        bot.callOnNeedsYou = value.callOnNeedsYou
        bot.voice = value.voice
        bot.groupOnly = value.access?.groupOnly == true
        return bot
      }
      return .snapshot(RosterSnapshot(bots: bots, attentionCount: envelope.data.attention?.count, position: position, chatIds: chatIds, chats: envelope.data.chats ?? [],
                                      timeZone: envelope.data.settings?.timezone.flatMap(TimeZone.init(identifier:)), callsOn: envelope.data.settings?.callsOn == true, attention: AttentionSnapshot.decode(state: body, attention: attention), botComputers: envelope.data.botComputers ?? [:]))
    case .botroomError(let status, let code, _):
      return status == 401 || code == "auth_required" ? .signedOut : .unreachable
    case .notBotroom, .authError:
      return .notBotroom
    }
  }

  private static func attention(_ reply: HTTPResult?) -> Data {
    guard let reply, case .ok(let body) = ServerReply.v1(status: reply.status, body: reply.body) else { return Data() }
    return body
  }

  func setPin(_ address: BotroomAddress, cookie: String, botId: String, pinned: Bool, expectedRevision: Int,
              operationId: String = CommandClient.newOperationId()) async -> RosterPinReply {
    let path = "/api/v1/bots/\(botId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(["/"])) ?? botId)/roster"
    guard let url = URL(string: address.originHeader + path) else { return .failed(nil) }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.httpBody = try? JSONEncoder().encode(
      Components.Schemas.BotRosterUpdate(expectedRevision: expectedRevision, operationId: operationId, pinned: pinned))
    let result: HTTPResult
    do { result = try await http.send(request) } catch .offline { return .offline } catch { return .unknown }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let body):
      guard let saved = try? JSONDecoder().decode(Components.Schemas.BotRosterUpdatedEnvelope.self, from: body),
            saved.data.botId == botId, saved.data.pinned == pinned else { return .unknown }
      return .saved
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      if status >= 500 { return .unknown }
      return status == 409 ? .stale(message) : .failed(message)
    case .notBotroom, .authError:
      return .unknown
    }
  }
}

enum RosterPinReply: Equatable, Sendable {
  case saved, stale(String), signedOut, offline, unknown, failed(String?)
}

public enum RosterPinOutcome: Equatable, Sendable {
  case saved
  case offline
  case failed(String)
}

private func zip(_ a: String?, _ b: String?) -> (String, String)? {
  guard let a, let b else { return nil }
  return (a, b)
}

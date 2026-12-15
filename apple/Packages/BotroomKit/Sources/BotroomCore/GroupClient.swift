import BotroomContract
import Foundation

public enum GroupReadFailure: Error, Equatable, Sendable { case signedOut, missing, offline, staleCursor, unavailable(String) }
public enum GroupPostResult: Equatable, Sendable {
  case accepted(GroupPostReceipt)
  case refused(String)
  case signedOut, offline, unknown
}

public struct GroupClient: Sendable {
  let http: any HTTPClient
  public init(http: any HTTPClient = URLSessionHTTPClient()) { self.http = http }

  public func list(_ address: BotroomAddress, cookie: String) async throws(GroupReadFailure) -> [GroupSummary] {
    try await directory(address, cookie: cookie).groups
  }

  public func directory(_ address: BotroomAddress, cookie: String) async throws(GroupReadFailure) -> GroupDirectory {
    let data = try await read(address, cookie: cookie, path: "/api/v1/workspace?transcript=none")
    struct Projection: Decodable {
      struct Body: Decodable { let groups: [GroupSummary]?; let bots: [StateEnvelope.Bot] }
      let data: Body
    }
    guard (try? JSONDecoder().decode(Components.Schemas.WorkspaceEnvelope.self, from: data)) != nil,
          let projection = try? JSONDecoder().decode(Projection.self, from: data).data,
          let choices = GroupChoices(workspace: data) else {
      throw .unavailable("Could not read your groups. Try again.")
    }
    let groups = projection.groups ?? []
    guard Set(projection.bots.map(\.id)).count == projection.bots.count,
          projection.bots.allSatisfy({ !$0.id.isEmpty }),
          Set(groups.map(\.id)).count == groups.count,
          groups.allSatisfy({ !$0.id.isEmpty && $0.revision >= 0 && $0.unread >= 0 && $0.created.isFinite && $0.lastActivity.isFinite &&
            Set($0.bots).count == $0.bots.count && $0.bots.allSatisfy({ !$0.isEmpty }) }) else {
      throw .unavailable("Could not read your groups. Try again.")
    }
    let ordered = groups.sorted { $0.created == $1.created ? $0.id < $1.id : $0.created < $1.created }
    return GroupDirectory(groups: ordered, bots: projection.bots.map { RosterBot(id: $0.id, name: $0.name, face: $0.face) }, choices: choices)
  }

  public func transcript(_ address: BotroomAddress, cookie: String, groupId: String) async throws(GroupReadFailure) -> GroupConversation {
    let data = try await read(address, cookie: cookie, path: "/api/v1/groups/\(CommandClient.part(groupId))/transcript")
    return try decodeTranscript(data, groupId: groupId)
  }

  public func page(_ address: BotroomAddress, cookie: String, groupId: String, cursor: GroupTranscriptCursor = .tail,
                   limit: Int = 100) async throws(GroupReadFailure) -> GroupConversation {
    guard (1...200).contains(limit) else { throw .unavailable("Choose between 1 and 200 messages.") }
    var query = [URLQueryItem(name: "limit", value: String(limit))]
    switch cursor {
    case .tail: break
    case .before(let id): query.append(URLQueryItem(name: "before", value: id))
    case .after(let id): query.append(URLQueryItem(name: "after", value: id))
    case .entry(let id): query.append(URLQueryItem(name: "entry", value: id))
    }
    let data = try await read(address, cookie: cookie, path: "/api/v1/groups/\(CommandClient.part(groupId))/transcript", query: query)
    let page = try decodeTranscript(data, groupId: groupId)
    guard page.window != nil else { throw .unavailable("Could not read this group’s message window. Try again.") }
    return page
  }

  private func decodeTranscript(_ data: Data, groupId: String) throws(GroupReadFailure) -> GroupConversation {
    guard (try? JSONDecoder().decode(Components.Schemas.GroupTranscriptEnvelope.self, from: data)) != nil,
          let projection = try? JSONDecoder().decode(GroupTranscriptProjection.self, from: data).data,
          projection.group.id == groupId, projection.group.revision >= 0, projection.readThrough >= 0,
          Set(projection.items.map(\.id)).count == projection.items.count,
          projection.items.allSatisfy({ !$0.id.isEmpty }) else {
      throw .unavailable("Could not read this group. Try again.")
    }
    if let window = projection.window {
      guard window.start >= 0, window.total >= window.start, projection.items.count <= window.total - window.start,
            window.firstId == projection.items.first?.id, window.lastId == projection.items.last?.id,
            window.hasEarlier == (window.start > 0), window.hasLater == (window.start + projection.items.count < window.total) else {
        throw .unavailable("Could not read this group’s message window. Try again.")
      }
    }
    return GroupConversation(group: projection.group, entryIds: projection.items.map(\.id), items: projection.items.compactMap(\.item), window: projection.window, status: projection.status,
                             queued: projection.queued, retry: projection.retry, readThrough: projection.readThrough,
                             unknownKinds: Array(Set(projection.items.compactMap(\.unknownKind))).sorted())
  }

  public static func messageBody(operationId: String, content: String, addressed: [String], replyTo: MessageReference? = nil) throws -> Data {
    if let replyTo, replyTo.messageIndex != 0 || replyTo.entryId.isEmpty || replyTo.entryId.count > 800 { throw GroupReadFailure.unavailable("Choose a message in this group.") }
    return try JSONEncoder().encode(GroupMessageBody(operationId: operationId, content: content, addressed: addressed, replyTo: replyTo))
  }

  public func post(_ address: BotroomAddress, cookie: String, groupId: String, body: Data) async -> GroupPostResult {
    var request = request(address, cookie: cookie, path: "/api/v1/groups/\(CommandClient.part(groupId))/messages")
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    let result: HTTPResult
    do { result = try await http.send(request) } catch .offline { return .offline } catch { return .unknown }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      struct Envelope: Decodable { let data: GroupPostReceipt }
      guard (try? JSONDecoder().decode(Components.Schemas.GroupPostedEnvelope.self, from: data)) != nil,
            let receipt = try? JSONDecoder().decode(Envelope.self, from: data).data,
            receipt.id > 0, receipt.id <= 9_007_199_254_740_991,
            receipt.addressed.allSatisfy({ !$0.isEmpty }), Set(receipt.addressed).count == receipt.addressed.count else { return .unknown }
      return .accepted(receipt)
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      if [400, 403, 404, 413, 422, 429].contains(status) { return .refused(message) }
      return .unknown
    default: return .unknown
    }
  }

  public func markRead(_ address: BotroomAddress, cookie: String, groupId: String, through: Int) async -> Bool {
    var request = request(address, cookie: cookie, path: "/api/v1/groups/\(CommandClient.part(groupId))/read")
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.httpBody = try? JSONEncoder().encode(Components.Schemas.GroupRead(through: through > 0 ? through : nil))
    guard let result = try? await http.send(request), case .ok = ServerReply.v1(status: result.status, body: result.body) else { return false }
    return true
  }

  func read(_ address: BotroomAddress, cookie: String, path: String, query: [URLQueryItem] = []) async throws(GroupReadFailure) -> Data {
    let result: HTTPResult
    do { result = try await http.send(request(address, cookie: cookie, path: path, query: query)) }
    catch .offline { throw .offline }
    catch { throw .unavailable("Could not connect to Botroom. Try again.") }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data): return data
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { throw .signedOut }
      if status == 403 || status == 404 { throw .missing }
      if code == "stale_cursor" { throw .staleCursor }
      throw .unavailable(message)
    default: throw .unavailable("Could not read Botroom's response. Try again.")
    }
  }

  private func request(_ address: BotroomAddress, cookie: String, path: String, query: [URLQueryItem] = []) -> URLRequest {
    let url = address.url(path)
    var request = URLRequest(url: query.isEmpty ? url : url.appending(queryItems: query))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    return request
  }
}

private struct GroupTranscriptProjection: Decodable {
  struct Body: Decodable {
    let group: GroupConversation.Header
    let items: [Entry]
    let window: GroupConversation.Window?
    let status: [GroupConversation.Status]
    let queued: [GroupConversation.Queued]
    let retry: [GroupConversation.Retry]
    let readThrough: Int
  }
  struct Entry: Decodable {
    let id: String
    let item: GroupConversationItem?
    let unknownKind: String?
    enum CodingKeys: String, CodingKey { case id, kind, at, body, author, authorName, you, addressed, botId, chatId, failed, failure, replyTo, runId, windowed, waitingOn }
    init(from decoder: any Decoder) throws {
      let value = try decoder.container(keyedBy: CodingKeys.self)
      id = try value.decode(String.self, forKey: .id)
      let raw = try value.decode(String.self, forKey: .kind)
      guard let kind = GroupConversationItem.Kind(rawValue: raw) else { item = nil; unknownKind = raw; return }
      let at = try value.decode(Double.self, forKey: .at)
      guard at.isFinite else { throw DecodingError.dataCorruptedError(forKey: .at, in: value, debugDescription: "Expected a finite message time.") }
      item = GroupConversationItem(id: id, kind: kind, at: at, body: try value.decode(String.self, forKey: .body),
        author: try value.decodeIfPresent(String.self, forKey: .author), authorName: try value.decodeIfPresent(String.self, forKey: .authorName),
        you: kind == .person ? try value.decode(Bool.self, forKey: .you) : false,
        addressed: kind == .person ? try value.decode([String].self, forKey: .addressed) : [],
        botId: kind == .bot ? try value.decode(String.self, forKey: .botId) : nil,
        chatId: kind == .bot ? try value.decode(String.self, forKey: .chatId) : nil,
        failed: try value.decodeIfPresent(String.self, forKey: .failed), failure: try value.decodeIfPresent(GroupConversationItem.Failure.self, forKey: .failure),
        replyTo: try value.decodeIfPresent(QuotedMessage.self, forKey: .replyTo), runId: try value.decodeIfPresent(String.self, forKey: .runId),
        windowed: kind == .bot ? try value.decodeIfPresent(Bool.self, forKey: .windowed) : nil,
        waitingOn: kind == .bot ? try value.decodeIfPresent([String].self, forKey: .waitingOn) : nil)
      unknownKind = nil
    }
  }
  let data: Body
}

struct GroupMessageBody: Codable {
  let operationId: String
  let content: String
  let addressed: [String]
  let replyTo: MessageReference?
}

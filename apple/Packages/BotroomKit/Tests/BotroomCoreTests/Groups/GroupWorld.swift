import Foundation
@testable import BotroomCore

actor GroupWorld: HTTPClient {
  enum Fate { case land, landAndLose, lose, refuse(Int, String), signOut }
  struct Group { var id: String; var name = "Weekend"; var mine = true; var archived = false; var persistent = false; var revision = 1; var people = ["account:two"]; var bots = ["chef", "pa"]; var card: String? = nil }
  struct Reply { var runId = "run-1"; var canRetry = true }

  var groups: [String: Group] = ["g1": Group(id: "g1")]
  var messages: [String: [String]] = [:]
  var reply: Reply? = Reply()
  var readsFail = false
  private var fates: [Fate] = []
  private var made: [String: String] = [:]
  private var posts: [(path: String, body: [String: Any])] = []
  private var heldRead: CheckedContinuation<Void, Never>?
  private var heldObserver: CheckedContinuation<Void, Never>?
  private var holdNextRead = false

  func next(_ fates: Fate...) { self.fates += fates }
  func setReadsFail(_ value: Bool) { readsFail = value }
  func change(_ id: String, _ edit: @Sendable (inout Group) -> Void) { if var group = groups[id] { edit(&group); group.revision += 1; groups[id] = group } }
  func remove(_ id: String) { groups[id] = nil }
  func setReply(_ value: Reply?) { reply = value }
  func postCount(_ suffix: String) -> Int { posts.filter { $0.path.hasSuffix(suffix) }.count }
  func operationIds(_ suffix: String) -> [String] { posts.filter { $0.path.hasSuffix(suffix) }.compactMap { $0.body["operationId"] as? String } }
  var total: Int { posts.count }
  func keys() -> [Set<String>] { posts.map { Set($0.body.keys) } }
  func body(_ suffix: String) -> Data? {
    posts.last { $0.path.hasSuffix(suffix) }.flatMap { try? JSONSerialization.data(withJSONObject: $0.body, options: [.sortedKeys]) }
  }
  func holdRead() { holdNextRead = true }
  func waitUntilHeld() async {
    if heldRead != nil { return }
    await withCheckedContinuation { heldObserver = $0 }
  }
  func releaseRead() { heldRead?.resume(); heldRead = nil }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let path = request.url?.path ?? ""
    if request.httpMethod == "POST" { return try post(path, request) }
    if readsFail { throw .unreachable }
    let answer = read(path)
    if holdNextRead, path == "/api/v1/workspace" {
      holdNextRead = false
      await withCheckedContinuation { continuation in
        heldRead = continuation
        heldObserver?.resume()
        heldObserver = nil
      }
    }
    return answer
  }

  private func post(_ path: String, _ request: URLRequest) throws(TransportFailure) -> HTTPResult {
    let body = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
    posts.append((path, body))
    let fate = fates.isEmpty ? Fate.land : fates.removeFirst()
    switch fate {
    case .lose: throw .unreachable
    case .refuse(let status, let message): return refusal(status, message)
    case .signOut: return refusal(401, "Sign in.", code: "auth_required")
    case .landAndLose: _ = land(path, body); throw .unreachable
    case .land: return land(path, body)
    }
  }

  private func land(_ path: String, _ body: [String: Any]) -> HTTPResult {
    let parts = path.split(separator: "/").map(String.init)
    let operation = body["operationId"] as? String ?? ""
    if path == "/api/v1/groups" {
      if let id = made[operation] { return ok(["id": id], 201) }
      let id = "made-\(made.count + 1)"
      made[operation] = id
      groups[id] = Group(id: id, name: body["name"] as? String ?? "", persistent: body["persistent"] as? Bool ?? false,
                         people: body["people"] as? [String] ?? [], bots: body["botIds"] as? [String] ?? [])
      if let message = body["message"] as? [String: Any], let content = message["content"] as? String { messages[id, default: []].append(content) }
      return ok(["id": id], 201)
    }
    let id = parts[3]
    guard var group = groups[id] else { return refusal(404, "Group not found.", code: "not_found") }
    switch parts[4] {
    case "members":
      let add = body["add"] as? Bool ?? false
      if let bot = body["botId"] as? String {
        group.bots.removeAll { $0 == bot }
        if add { group.bots.append(bot) }
      } else if let person = body["person"] as? String {
        group.people.removeAll { $0 == person }
        if add { group.people.append(person) }
      }
    case "settings":
      if let name = body["name"] as? String { group.name = name }
      if let keep = body["persistent"] as? Bool { group.persistent = keep }
    case "leave": groups[id] = nil; return ok(["ok": true])
    case "restore": group.archived = false
    case "retry":
      reply = nil
      return ok(["id": 7], 202)
    default: return refusal(404, "No.", code: "not_found")
    }
    group.revision += 1
    groups[id] = group
    return ok(["ok": true])
  }

  private func read(_ path: String) -> HTTPResult {
    if path == "/api/v1/workspace" {
      return ok([
        "bots": [["id": "chef", "name": "Chef", "access": ["mine": true, "sharedWith": [["key": "account:two", "name": "Naledi"]]]],
                 ["id": "pa", "name": "PA", "access": ["mine": true, "sharedWith": []]],
                 ["id": "gardener", "name": "Gardener", "access": ["mine": false, "sharedWith": []]],
                 ["id": "hidden", "name": "Hidden", "access": ["mine": false, "groupOnly": true, "sharedWith": []]]],
        "chats": [], "viewer": ["owner": true],
        "people": [["key": "owner", "name": "BK", "email": "a@example.com", "you": true], ["key": "account:two", "name": "Naledi", "email": NSNull(), "you": false]],
        "groups": groups.values.sorted { $0.id < $1.id }.map(summary),
      ])
    }
    let parts = path.split(separator: "/").map(String.init)
    guard parts.count > 4, let group = groups[parts[3]] else { return refusal(404, "Group not found.", code: "not_found") }
    if parts[4] == "windows" {
      guard parts[5] == "run-1" else { return refusal(404, "Nothing was saved for this reply.", code: "not_found") }
      let message: [String: Any] = ["id": "m1", "kind": "person", "at": 1000, "author": "BK", "text": "Plan lunch", "toBot": true]
      return ok(["runId": "run-1", "botId": "chef", "botName": "Chef", "askedBy": "BK", "total": 2, "shown": [message], "leftOut": [message], "leftOutCount": 1,
                 "memory": ["allowed": [["id": "n1", "title": "Likes lemon"]], "withheld": ["About you"]]])
    }
    let items: [[String: Any]] = (messages[group.id] ?? []).enumerated().map { index, text in
      ["id": "m\(index)", "kind": "person", "at": 1000, "body": text, "you": true, "addressed": [] as [String]]
    } + [["id": "b1", "kind": "bot", "at": 2000, "body": "", "botId": "chef", "chatId": "c1", "runId": "run-1", "failed": "It broke",
          "failure": ["kind": "unknown", "text": "It broke"], "windowed": true, "waitingOn": ["Naledi"]]]
    let ids = items.map { $0["id"] as? String ?? "" }
    let retry: [[String: Any]] = reply.map { [["botId": "chef", "chatId": "c1", "runId": $0.runId, "canRetry": $0.canRetry, "failedModels": [["provider": "openai", "id": "one"]]]] } ?? []
    return ok(["group": ["id": group.id, "name": group.name, "revision": group.revision], "items": items,
               "window": ["start": 0, "total": ids.count, "firstId": ids.first as Any, "lastId": ids.last as Any, "hasEarlier": false, "hasLater": false],
               "status": [], "queued": [], "retry": retry, "readThrough": 1])
  }

  private func summary(_ group: Group) -> [String: Any] {
    ["id": group.id, "name": group.name, "mine": group.mine, "archived": group.archived, "archivedAt": NSNull(), "persistent": group.persistent,
     "revision": group.revision, "people": [["key": "owner", "name": "BK", "you": true]] + group.people.map { ["key": $0, "name": "Naledi", "you": false] },
     "bots": group.bots, "preview": "", "unread": 0, "created": 1000, "lastActivity": 2000, "closing": NSNull(), "closeError": NSNull(),
     "roster": ["signal": group.card == nil ? NSNull() : "input" as Any,
                "waiting": group.card.map { ["label": "Chef asks you", "count": 1, "chatId": "c1", "card": $0] as [String: Any] } ?? NSNull() as Any] as [String: Any]]
  }

  private func ok(_ data: [String: Any], _ status: Int = 200) -> HTTPResult {
    HTTPResult(status: status, headers: [:], body: try! JSONSerialization.data(withJSONObject: ["data": data, "meta": ["requestId": "groups", "contractVersion": "1"]]))
  }

  private func refusal(_ status: Int, _ message: String, code: String = "invalid_input") -> HTTPResult {
    HTTPResult(status: status, headers: [:], body: try! JSONSerialization.data(withJSONObject: ["error": ["code": code, "message": message]]))
  }
}

@MainActor final class GroupDesk {
  var current = true
  var signedOut = 0
  let world = GroupWorld()
  let folder = FileManager.default.temporaryDirectory.appending(path: "group-desk-\(UUID())")
  private(set) var rooms: GroupRoomStore!

  init() {
    rooms = GroupRoomStore(address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: "one", client: GroupClient(http: world),
                           cache: RosterCache(base: folder).groups(partition: "one"), storageBase: folder,
                           isCurrent: { [weak self] in self?.current ?? false },
                           onSignedOut: { [weak self] in self?.signedOut += 1; self?.current = false })
  }

  deinit { try? FileManager.default.removeItem(at: folder) }

  func changes() async -> GroupChangeStore {
    await rooms.read()
    let store = rooms.changes(for: "g1")
    await store.refresh()
    return store
  }

  func group(_ id: String = "g1") -> GroupSummary? { rooms.summaries.first { $0.id == id } }
}

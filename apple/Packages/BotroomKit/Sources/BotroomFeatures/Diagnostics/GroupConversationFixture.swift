#if DEBUG
import BotroomCore
import BotroomDesign
import Foundation
import SwiftUI

struct GroupConversationFixture: View {
  static var requested: Bool { ProcessInfo.processInfo.arguments.contains("--group-conversation-fixture") }
  private static func argument(_ name: String) -> String? {
    let args = ProcessInfo.processInfo.arguments
    guard let index = args.firstIndex(of: name), args.indices.contains(index + 1) else { return nil }
    return args[index + 1]
  }
  private var selected: GroupSummary? {
    guard let room else { return nil }
    if let id = Self.argument("--group-interactions-id") { return room.groups.summaries.first { $0.id == id } }
    return room.groups.summaries.first
  }
  @State private var room: RoomStore?
  @State private var problem: String?

  var body: some View {
    NavigationStack {
      if let room, let group = selected {
        GroupConversationView(group: group, room: room)
      } else if let problem { Text(problem) }
      else { Text("Opening the sample group…") }
    }
    .task {
      do {
        let origin = Self.argument("--group-interactions-origin")
        let address = try BotroomAddress.parse(origin ?? "groups.example.com", allowLoopbackHTTP: origin != nil)
        guard origin == nil || ["127.0.0.1", "localhost"].contains(address.origin.host ?? "") else {
          problem = "The group fixture requires a loopback server."
          return
        }
        let directory = FileManager.default.temporaryDirectory.appending(path: origin == nil ? "group-design-fixture" : "group-interactions-fixture")
        let http: any HTTPClient = origin == nil ? GroupRenderHTTP() : URLSessionHTTPClient()
        let next = RoomStore(profile: ConnectionProfile(address: address,
          account: Account(id: "group-render", name: "BK", email: "reader@example.com")), cookie: "fixture",
          client: RosterClient(http: http), cache: RosterCache(base: directory), storageBase: directory,
          groups: GroupClient(http: http), onSignedOut: {})
        if origin == nil { await next.read() } else { await next.start() }
        await next.groups.read()
        let id = Self.argument("--group-interactions-id")
        if let group = next.groups.summaries.first(where: { id == nil || $0.id == id }), let store = next.groups.conversation(for: group.id) {
          await store.open()
          if ProcessInfo.processInfo.arguments.contains("--group-quote-fixture"),
             let source = store.conversation?.items.last(where: { $0.kind == .bot }) {
            store.draft = "Let’s keep lunch at one."
            store.reply(to: source, authorName: "Chef")
          }
        }
        room = next
      } catch { problem = "Could not open the sample group: \(error)" }
    }
    .onDisappear { room?.endSession(); Task { await room?.stop() } }
  }
}

actor GroupRenderHTTP: HTTPClient {
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let data: [String: Any]
    let group: [String: Any] = ["id": "weekend", "name": "Weekend", "archived": false, "persistent": true, "revision": 1,
      "people": [["key": "owner", "name": "BK", "you": true], ["key": "account:other", "name": "Naledi", "you": false]],
      "bots": ["chef", "pa"], "preview": "Chef: Lunch at one.", "unread": 0, "created": 1000, "lastActivity": 2000]
    let bots: [[String: Any]] = [["id": "chef", "name": "Chef"], ["id": "pa", "name": "PA"]]
    if request.url?.path == "/api/v1/state" { data = ["bots": bots, "chats": []] }
    else if request.url?.path == "/api/v1/workspace" { data = ["bots": bots, "chats": [], "groups": [group], "viewer": ["owner": true]] }
    else if request.url?.path.hasSuffix("/transcript") == true {
      let rows: [[String: Any]] = [
        ["id": "m1", "kind": "person", "at": 1_794_800_000_000, "body": "Could we make lunch easy on Saturday?", "authorName": "Naledi", "you": false, "addressed": ["chef"]],
        ["id": "m2", "kind": "person", "at": 1_794_800_001_000, "body": "Something we can prepare in the morning.", "authorName": "BK", "you": true, "addressed": ["chef"]],
        ["id": "backing:entry:0", "kind": "bot", "at": 1_794_800_002_000, "body": "A tray of roast vegetables and lemon chicken would work. Both can be prepared in the morning.\n\nI’d keep lunch at one, then leave the afternoon open.", "botId": "chef", "chatId": "backing"],
      ]
      data = ["group": ["id": "weekend", "name": "Weekend", "revision": 1], "items": rows,
        "window": ["start": 0, "total": 3, "firstId": "m1", "lastId": "backing:entry:0", "hasEarlier": false, "hasLater": false],
        "status": [], "queued": [], "retry": [], "readThrough": 2]
    } else if request.url?.path.hasSuffix("/message-interactions/read") == true,
              let body = request.httpBody, let input = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let targets = input["targets"] as? [[String: Any]] {
      data = ["messages": targets.map { ["target": $0, "revision": 0, "reactions": []] }]
    } else { throw .unreachable }
    guard let body = try? JSONSerialization.data(withJSONObject: ["data": data, "meta": ["requestId": "group-render", "contractVersion": "1"]]) else { throw .unreachable }
    return HTTPResult(status: 200, headers: [:], body: body)
  }
}
#endif

import Foundation
import Testing
@testable import BotroomCore

private actor RosterReadGate: HTTPClient {
  private var current: HTTPResult
  private var holdAll = false
  private var holdNext = false
  private var waiting: [(CheckedContinuation<HTTPResult, Never>, HTTPResult)] = []
  private var arrival: CheckedContinuation<Void, Never>?

  init(_ current: HTTPResult) { self.current = current }
  func reply(_ next: HTTPResult) { current = next }
  func hold(all: Bool = false) { holdAll = all; holdNext = true }
  func waitForHeldRead() async {
    if !waiting.isEmpty { return }
    await withCheckedContinuation { arrival = $0 }
  }
  func release(using next: HTTPResult? = nil) {
    holdAll = false
    holdNext = false
    let reads = waiting
    waiting = []
    for (continuation, captured) in reads { continuation.resume(returning: next ?? captured) }
  }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/attention" { return ScriptedTranscripts.missing }
    guard holdAll || holdNext else { return current }
    holdNext = false
    let captured = current
    return await withCheckedContinuation { continuation in
      waiting.append((continuation, captured))
      arrival?.resume()
      arrival = nil
    }
  }
}

@MainActor
@Suite struct RoomActivityOrderingTests {
  private func snapshot(_ states: [(String, String, String, String)], position: (String, String)? = nil, replayPosition: (String, String)? = nil) -> HTTPResult {
    let bots = states.map { id, state, _, _ in
      ["id": id, "name": id, "activity": ["state": state, "chatId": "c-\(id)", "needsYou": state == "needs-you" ? 1 : 0]] as [String: Any]
    }
    let chats = states.map { id, state, outcome, run in
      ["id": "c-\(id)", "botId": id, "title": "Desk", "busy": state == "working", "archived": false,
       "lastRunStatus": outcome, "lastRunId": run] as [String: Any]
    }
    var meta = ["requestId": "r", "contractVersion": "1"]
    if let replay = replayPosition ?? position { meta["epoch"] = replay.0; meta["cursor"] = replay.1 }
    var data: [String: Any] = ["bots": bots, "chats": chats]
    if let position { data["activityPosition"] = ["epoch": position.0, "cursor": position.1] }
    return HTTPResult(status: 200, headers: [:], body: try! JSONSerialization.data(withJSONObject: [
      "data": data, "meta": meta,
    ]))
  }

  private func room(_ server: RosterReadGate) throws -> RoomStore {
    let profile = ConnectionProfile(address: try BotroomAddress.parse("botroom.example.com"), account: Account(id: "u", name: "BK", email: "bk@example.com"))
    return RoomStore(profile: profile, cookie: "c", client: RosterClient(http: server),
                     cache: RosterCache(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))) {}
  }

  private func event(_ bot: String, _ state: String, epoch: String = "e", cursor: String = "1") -> LiveEvent {
    LiveEvent(type: "bot.activity", epoch: epoch, cursor: cursor, resources: ["botId": .string(bot)],
              data: .init(activity: BotActivity(state: state, needsYouCount: state == "needs-you" ? 1 : 0, chatId: "c-\(bot)")))
  }

  private func waitUntil(_ ready: () -> Bool) async throws {
    for _ in 0..<200 {
      if ready() { return }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(ready())
  }

  @Test(arguments: [("10", "10", "9")])
  func aSnapshotCoversBufferedActivityEvenWhenItArrivesLater(_ cursors: (String, String, String)) async throws {
    let idle = snapshot([("a", "idle", "completed", "a1")], position: ("e", cursors.0), replayPosition: ("e", cursors.1))
    let server = RosterReadGate(idle)
    let room = try room(server)
    await room.read()
    room.handle(.dropped)
    room.handle(.opened)
    await room.read()
    let epoch = room.activityEpoch
    room.apply(event("a", "working", cursor: cursors.2))
    room.apply(event("a", "idle", cursor: cursors.0))
    await server.reply(snapshot([("a", "idle", "completed", "a1")], position: ("e", cursors.0)))
    await room.read()
    #expect(room.bots.first?.activity?.state == "idle")
    room.apply(event("a", "needs-you", cursor: cursors.2))
    #expect(room.bots.first?.activity?.state == "idle")
    #expect(room.activityEpoch == epoch)
    await room.read()
    #expect(room.bots.first?.activity?.state == "idle")
    await room.stop()
  }

  @Test func aNewServerEpochWaitsForASilentSnapshotInsteadOfPatchingOldState() async throws {
    let server = RosterReadGate(snapshot([("a", "working", "running", "a1")], position: ("old", "30")))
    let room = try room(server)
    await room.read()
    let epoch = room.activityEpoch
    room.apply(event("a", "needs-you", epoch: "new", cursor: "1"))
    #expect(room.bots.first?.activity?.state == "working")
    #expect(room.activityEpoch > epoch)
    await server.reply(snapshot([("a", "needs-you", "running", "a1")], position: ("new", "1")))
    await room.read()
    #expect(room.bots.first?.activity?.state == "needs-you")
    let newEpoch = room.activityEpoch
    room.apply(event("a", "working", epoch: "old", cursor: "31"))
    #expect(room.bots.first?.activity?.state == "needs-you")
    #expect(room.activityEpoch == newEpoch)
    await room.stop()
  }
}

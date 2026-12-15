import Foundation
import Testing
@testable import BotroomCore

@Suite struct ServerSentEventTests {
  func parse(_ text: String) -> ([ServerSentEvent], ServerSentEventParser) {
    var splitter = LineSplitter()
    var parser = ServerSentEventParser()
    var events: [ServerSentEvent] = []
    for byte in Array(text.utf8) {
      if let line = splitter.feed(byte), let event = parser.feed(line) { events.append(event) }
    }
    return (events, parser)
  }

  @Test func botroomsStreamParses() {
    let stream = "retry: 3000\n\nid: e1:42\nevent: bot.activity\ndata: {\"type\":\"bot.activity\"}\n\n: ping\n\nid: e1:43\nevent: reset\ndata: {}\n\n"
    let (events, parser) = parse(stream)
    #expect(events == [
      ServerSentEvent(id: "e1:42", event: "bot.activity", data: "{\"type\":\"bot.activity\"}"),
      ServerSentEvent(id: "e1:43", event: "reset", data: "{}"),
    ])
    #expect(parser.retryMilliseconds == 3000)
    #expect(parser.lastEventId == "e1:43")
  }

}

@MainActor
@Suite struct RoomStoreTests {
  let profile = ConnectionProfile(address: try! BotroomAddress.parse("botroom.example.com"), account: Account(id: "u1", name: "BK", email: "bk@example.com"))

  func store(_ server: FakeServer, grace: Duration = .seconds(2), signedOut: @escaping @MainActor () -> Void = {}) -> RoomStore {
    let cache = RosterCache(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
    return RoomStore(profile: profile, cookie: "tok", client: RosterClient(http: server), cache: cache, reconnectGrace: grace, onSignedOut: signedOut)
  }

  static func state(_ bots: String, attention: Int? = nil) -> HTTPResult {
    let attentionJSON = attention.map { #","attention":{"count":\#($0)}"# } ?? ""
    return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[\#(bots)],"chats":[],"selected":null,"view":{"entries":[]}\#(attentionJSON)},"meta":{"requestId":"r","contractVersion":"1","epoch":"e1","cursor":"5"}}"#.utf8))
  }

  @Test func a401EndsTheSignIn() async {
    let server = FakeServer()
    server.replies = ["GET /api/v1/state": FakeServer.authRequired]
    var ended = false
    let store = store(server) { ended = true }
    await store.read()
    #expect(ended)
  }

}

@MainActor
@Suite struct RoomStoreStopTests {
  @Test func aReplyAfterStopChangesNothing() async {
    let server = SlowState()
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let cache = RosterCache(base: base)
    let profile = ConnectionProfile(address: try! BotroomAddress.parse("botroom.example.com"), account: Account(id: "u1", name: "BK", email: "bk@example.com"))
    var ended = false
    let store = RoomStore(profile: profile, cookie: "tok", client: RosterClient(http: server), cache: cache) { ended = true }
    let reading = Task { await store.read() }
    await server.waitForRequest()
    await store.stop()
    server.release()
    await reading.value
    #expect(store.bots.isEmpty)
    #expect(cache.load(partition: profile.partition) == nil)
    #expect(!ended)
  }
}

final class SlowState: HTTPClient, @unchecked Sendable {
  private let lock = NSLock()
  private var arrived: CheckedContinuation<Void, Never>?
  private var gate: CheckedContinuation<Void, Never>?
  private var didArrive = false
  func waitForRequest() async {
    await withCheckedContinuation { c in lock.withLock { if didArrive { c.resume() } else { arrived = c } } }
  }
  func release() { lock.withLock { gate?.resume(); gate = nil } }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/attention" { return ScriptedTranscripts.missing }
    await withCheckedContinuation { c in lock.withLock { gate = c; didArrive = true; arrived?.resume(); arrived = nil } }
    return FakeServer.authRequired
  }
}

@MainActor
@Suite struct RoomStoreSignOutTests {
  @Test func aReplyForASignedOutAccountWritesNoCache() async {
    let server = FakeServer()
    server.replies = ["GET /api/v1/state": RoomStoreTests.state(#"{"id":"b1","name":"A's private bot"}"#)]
    let cache = RosterCache(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
    let profile = ConnectionProfile(address: try! BotroomAddress.parse("botroom.example.com"), account: Account(id: "u1", name: "BK", email: "bk@example.com"))
    var signedIn = false
    let store = RoomStore(profile: profile, cookie: "tok", client: RosterClient(http: server), cache: cache, isCurrent: { signedIn }) {}
    await store.read()
    #expect(cache.load(partition: profile.partition) == nil)
    #expect(store.bots.isEmpty)
    signedIn = true
    await store.read()
    #expect(store.bots.map(\.name) == ["A's private bot"])
  }
}

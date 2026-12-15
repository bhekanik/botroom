import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct RosterPinTests {
  private let profile = ConnectionProfile(address: try! BotroomAddress.parse("botroom.example.com"),
                                          account: Account(id: "u1", name: "BK", email: "bk@example.com"))

  private func store(_ server: any HTTPClient, base: URL = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString),
                     signedOut: @escaping @MainActor () -> Void = {}) -> RoomStore {
    RoomStore(profile: profile, cookie: "tok", client: RosterClient(http: server), cache: RosterCache(base: base), onSignedOut: signedOut)
  }

  static func state(pinned: Bool, revision: Int, signal: String? = nil) -> HTTPResult {
    let a = #"{"id":"a","name":"A","roster":{"pinned":false,"revision":1,"lastMessageAt":1794538000000,"lastMessageId":"m2"\#(signal.map { #","signal":"\#($0)""# } ?? "")}}"#
    let b = #"{"id":"b","name":"B","roster":{"pinned":\#(pinned),"revision":\#(revision)\#(pinned ? #","pinOrder":0"# : ""),"lastMessageAt":1794530000000,"lastMessageId":"m1"}}"#
    let bots = pinned ? "\(b),\(a)" : "\(a),\(b)"
    return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[\#(bots)],"chats":[]},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
  }

  static func saved(pinned: Bool, revision: Int) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"botId":"b","pinned":\#(pinned),"revision":\#(revision)},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
  }

  static let stale = HTTPResult(status: 409, headers: [:], body: Data(#"{"error":{"code":"conflict","message":"Your pins changed. Refresh before trying again.","retryable":false,"requestId":"r"}}"#.utf8))

  @Test func muteShowsAtOnceAndAFailureChangesItBackWithTheServerReason() async throws {
    func saved(_ muted: Bool) -> HTTPResult {
      HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"botId":"a","muted":\#(muted)},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
    }
    let refused = HTTPResult(status: 503, headers: [:], body: Data(#"{"error":{"code":"unavailable","message":"Notification settings are unavailable.","retryable":true,"requestId":"r"}}"#.utf8))
    let server = NerdServer([muteState(false), saved(true), refused, muteState(true), saved(false)], holdAt: 2)
    let room = store(server)
    await room.read()
    let muting = Task { await room.setNotificationsMuted(true, botId: "a") }
    await server.waitForHold()
    #expect(room.bots.first?.notificationsMuted == true)
    await server.release()
    #expect(await muting.value == .done)
    let post = try #require(await server.requests.last)
    #expect(post.url?.path == "/api/v1/bots/a/notifications")
    #expect(post.value(forHTTPHeaderField: "Origin") == profile.address.originHeader)

    #expect(await room.setNotificationsMuted(false, botId: "a") == .refused("Notification settings are unavailable."))
    #expect(room.bots.first?.notificationsMuted == true)
    #expect(await room.setNotificationsMuted(false, botId: "a") == .done)
    #expect(room.bots.first?.notificationsMuted == false)
    let requests = await server.requests
    #expect(requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "POST", "GET", "POST"])
    for attempt in requests.filter({ $0.httpMethod == "POST" }).dropFirst() {
      let data = try #require(attempt.httpBody)
      let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
      #expect(body["muted"] as? Bool == false)
    }
  }

  @Test func aLostMuteReplyIsReadBackAndNeverSentTwice() async {
    let lost = HTTPResult(status: 502, headers: [:], body: Data())
    let server = NerdServer([muteState(false), lost, muteState(true)])
    let room = store(server)
    await room.read()
    #expect(await room.setNotificationsMuted(true, botId: "a") == .done)
    #expect(room.bots.first?.notificationsMuted == true)
    let requests = await server.requests
    #expect(requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET"])
  }

  private func muteState(_ muted: Bool) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"a","name":"A","notificationsMuted":\#(muted)}],"chats":[]},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
  }

  @Test func pinningPostsTheRevisionThenTakesTheServersOrder() async throws {
    let server = NerdServer([Self.state(pinned: false, revision: 3), Self.saved(pinned: true, revision: 4), Self.state(pinned: true, revision: 4)])
    let room = store(server)
    await room.read()
    #expect(room.bots.map(\.id) == ["a", "b"])
    #expect(await room.setPin(botId: "b", pinned: true) == .saved)
    #expect(room.bots.map(\.id) == ["b", "a"])
    #expect(room.orderMovesLive)
    let requests = await server.requests
    #expect(requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET"])
    let post = try #require(requests.first { $0.httpMethod == "POST" })
    #expect(post.url?.path == "/api/v1/bots/b/roster")
    #expect(post.value(forHTTPHeaderField: "Origin") == profile.address.originHeader)
    let data = try #require(post.httpBody)
    let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    #expect(body["pinned"] as? Bool == true)
    #expect(body["expectedRevision"] as? Int == 3)
    #expect(UUID(uuidString: body["operationId"] as? String ?? "") != nil)
  }

  @Test func aStaleRevisionKeepsTheServersOrderAndSaysWhy() async {
    let server = NerdServer([Self.state(pinned: false, revision: 3), Self.stale, Self.state(pinned: false, revision: 5)])
    let room = store(server)
    await room.read()
    #expect(await room.setPin(botId: "b", pinned: true) == .failed("Your pins changed. Refresh before trying again."))
    #expect(room.bots.map(\.id) == ["a", "b"])
    #expect(room.bots.last?.roster?.revision == 5)
  }

  @Test func aLostResponseIsSettledByTheReadNotAReplay() async {
    let server = NerdServer([Self.state(pinned: false, revision: 3), ScriptedTranscripts.missing, Self.state(pinned: true, revision: 4)])
    let room = store(server)
    await room.read()
    #expect(await room.setPin(botId: "b", pinned: true) == .saved)
    #expect(room.bots.map(\.id) == ["b", "a"])
    #expect(await server.requests.filter { $0.httpMethod == "POST" }.count == 1)
  }

  @Test(arguments: [true, false])
  func aFailedWriteAndReadRestoreThePreviousPlacement(pinned: Bool) async {
    let unavailable = HTTPResult(status: 500, headers: [:], body: Data(#"{"error":{"code":"unavailable","message":"Unavailable","retryable":true,"requestId":"r"}}"#.utf8))
    let server = NerdServer([Self.state(pinned: !pinned, revision: 3), unavailable, unavailable], holdAt: 3)
    let room = store(server)
    await room.read()
    let previous = room.bots.first { $0.id == "b" }?.roster
    let change = Task { await room.setPin(botId: "b", pinned: pinned) }
    await server.waitForHold()
    #expect(room.bots.first { $0.id == "b" }?.roster == previous)
    #expect(await room.setPin(botId: "b", pinned: pinned) == .failed(RoomStore.pinFailed))
    await server.release()
    #expect(await change.value == .failed(RoomStore.pinFailed))
    #expect(room.bots.first { $0.id == "b" }?.roster == previous)
    let requests = await server.requests
    #expect(requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET"])
  }

  @Test func anOptimisticPinIsNotConfirmationForAnotherTap() async {
    let server = NerdServer([Self.state(pinned: false, revision: 3), Self.saved(pinned: true, revision: 4),
                             Self.state(pinned: true, revision: 4)], holdAt: 2)
    let room = store(server)
    await room.read()
    let change = Task { await room.setPin(botId: "b", pinned: true) }
    await server.waitForHold()
    #expect(await room.setPin(botId: "b", pinned: true) == .failed(RoomStore.pinFailed))
    #expect(await room.setPin(botId: "b", pinned: false) == .failed(RoomStore.pinFailed))
    await server.release()
    #expect(await change.value == .saved)
    #expect(await server.requests.filter { $0.httpMethod == "POST" }.count == 1)
  }

  @Test func aLateReadCannotConfirmAPinAfterTheRoomStops() async {
    let server = NerdServer([Self.state(pinned: false, revision: 3), ScriptedTranscripts.missing,
                             Self.state(pinned: true, revision: 4)], holdAt: 3)
    let room = store(server)
    await room.read()
    let change = Task { await room.setPin(botId: "b", pinned: true) }
    await server.waitForHold()
    await room.stop()
    await server.release()
    #expect(await change.value == .failed(RoomStore.pinFailed))
    #expect(room.bots.first { $0.id == "b" }?.roster?.pinned == false)
  }

  @Test func offlineKeepsTheCachedPinsAndSendsNothing() async {
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: base) }
    let first = store(NerdServer([Self.state(pinned: true, revision: 2)]), base: base)
    await first.read()
    let offline = FakeServer()
    offline.failure = .offline
    let relaunched = store(offline, base: base)
    #expect(relaunched.bots.map(\.id) == ["b", "a"])
    #expect(relaunched.bots.first?.roster?.pinned == true)
    await relaunched.read()
    #expect(relaunched.connection == .offline)
    let sent = offline.sent.count
    #expect(await relaunched.setPin(botId: "b", pinned: false) == .offline)
    #expect(offline.sent.count == sent)
    #expect(relaunched.bots.map(\.id) == ["b", "a"])
  }

  private func waitUntil(_ ready: () -> Bool) async throws {
    for _ in 0..<500 where !ready() { try await Task.sleep(for: .milliseconds(10)) }
  }
}

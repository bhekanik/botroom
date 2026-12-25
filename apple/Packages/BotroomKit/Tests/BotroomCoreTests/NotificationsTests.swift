import Foundation
import Testing
@testable import BotroomCore

final class ScriptedServer: HTTPClient, @unchecked Sendable {
  enum Reply { case result(HTTPResult), failure(TransportFailure) }
  private var queues: [String: [Reply]] = [:]
  private(set) var sent: [URLRequest] = []
  private let lock = NSLock()

  func on(_ key: String, _ replies: Reply...) { lock.withLock { queues[key, default: []].append(contentsOf: replies) } }
  func replace(_ key: String, _ replies: Reply...) { lock.withLock { queues[key] = replies } }

  private var heldKey: String?
  private var arrived: CheckedContinuation<Void, Never>?
  private var didArrive = false
  private var gate: CheckedContinuation<Void, Never>?

  func hold(_ key: String) { lock.withLock { heldKey = key } }
  func waitForHeld() async {
    await withCheckedContinuation { continuation in
      lock.withLock { if didArrive { continuation.resume() } else { arrived = continuation } }
    }
  }
  func release() { lock.withLock { gate?.resume(); gate = nil; heldKey = nil } }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let key = (request.httpMethod ?? "GET") + " " + (request.url?.path ?? "")
    if lock.withLock({ heldKey == key }) {
      await withCheckedContinuation { continuation in
        lock.withLock {
          gate = continuation
          didArrive = true
          arrived?.resume()
          arrived = nil
        }
      }
    }
    let reply: Reply? = lock.withLock {
      sent.append(request)
      guard var queue = queues[key], !queue.isEmpty else { return nil }
      let next = queue.count > 1 ? queue.removeFirst() : queue[0]
      queues[key] = queue
      return next
    }
    switch reply {
    case .result(let result): return result
    case .failure(let failure): throw failure
    case nil: return HTTPResult(status: 404, headers: [:], body: Data(#"{"error":{"code":"not_found","message":"Not found."}}"#.utf8))
    }
  }

  func requests(_ key: String) -> [URLRequest] {
    lock.withLock { sent.filter { ($0.httpMethod ?? "GET") + " " + ($0.url?.path ?? "") == key } }
  }

  func json(_ request: URLRequest) -> [String: Any] {
    (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data())) as? [String: Any] ?? [:]
  }

  static func ok(_ data: String, status: Int = 200) -> Reply {
    .result(HTTPResult(status: status, headers: [:], body: Data(#"{"data":\#(data),"meta":{"requestId":"00000000-0000-4000-8000-000000000000","contractVersion":"1"}}"#.utf8)))
  }

  static func error(_ status: Int, _ code: String) -> Reply {
    .result(HTTPResult(status: status, headers: [:], body: Data(#"{"error":{"code":"\#(code)","message":"No."}}"#.utf8)))
  }

  static func approval(_ status: String, decision: String? = nil, updated: Int = 7) -> Reply {
    let decided = decision.map { "\"\($0)\"" } ?? "null"
    let payload = #"{"jobId":"j1","generation":1,"workspaceId":"w","deadline":1800000000000,"engine":"codex","kind":"command","nativeRequestId":"n1","sessionId":"s1","details":{}}"#
    return ok(#"{"id":"a1","jobId":"j1","generation":"1","workerId":"w1","fingerprint":"fp-1","status":"\#(status)","decision":\#(decided),"payload":\#(payload),"review":null,"checkError":null,"created":1,"updated":\#(updated),"released":false}"#)
  }

  static func receipt(_ status: String, decision: String = "allow") -> Reply {
    ok(#"{"operationId":"00000000-0000-4000-8000-000000000001","operation":"approval.decide","approvalId":"a1","decision":"\#(decision)","status":"\#(status)"}"#)
  }
}

private let profile = ConnectionProfile(address: try! BotroomAddress.parse("botroom.example.com"), account: Account(id: "u1", name: "BK", email: "bk@example.com"))
private func temporaryFolder() -> URL { FileManager.default.temporaryDirectory.appending(path: UUID().uuidString) }

@Suite struct DeepLinkTests {
  @Test func followsOnlyTheWebsSafePaths() {
    #expect(DeepLink.parse("/b/bot_1/c/chat-9?card=approval-a1") == .conversation(botId: "bot_1", chatId: "chat-9", card: "approval-a1"))
    #expect(DeepLink.parse("/b/bot_1/c/chat-9") == .conversation(botId: "bot_1", chatId: "chat-9", card: nil))
    #expect(DeepLink.parse("/b/bot_1") == .bot(botId: "bot_1"))
    #expect(DeepLink.parse("/g/home?card=thread-1%3A4%3A0") == .group(id: "home", entry: "thread-1:4:0"))
    #expect(DeepLink.parse("/g/home") == .group(id: "home", entry: nil))
    #expect(DeepLink.parse("/g/new") == .home)
    #expect(DeepLink.parse("/needs-you") == .home)
    #expect(DeepLink.parse("/") == .home)
    #expect(DeepLink.parse(nil) == .home)
    #expect(DeepLink.parse("https://evil.example/b/x/c/y") == .home)
    #expect(DeepLink.parse("//evil.example/b/x") == .home)
    #expect(DeepLink.parse("/b/x/c/y?card=a&next=/settings") == .home)
    #expect(DeepLink.parse("/b/x/c/y/extra") == .home)
    #expect(DeepLink.parse("/b/x%2F../c/y") == .home)
  }

  @Test func readsAnApprovalPayload() {
    let payload = PushPayload(userInfo: [
      "aps": ["alert": ["title": "ButlerBot", "body": "Needs you"], "badge": 2, "category": "approval"],
      "v": 1, "kind": "input", "botId": "b1", "botName": "ButlerBot", "tag": "t", "url": "/b/b1/c/c1?card=approval-a1", "cardId": "approval-a1",
    ])
    #expect(payload.kind == .input)
    #expect(payload.approvalId == "a1")
    #expect(payload.link == .conversation(botId: "b1", chatId: "c1", card: "approval-a1"))
  }

  @Test func aBadgeOnlyPushAndAnUnknownVersionOpenHome() {
    let badge = PushPayload(userInfo: ["aps": ["badge": 0]])
    #expect(badge.kind == .badge)
    #expect(badge.link == .home)
    let future = PushPayload(userInfo: ["v": 2, "kind": "input", "url": "/b/b1/c/c1", "cardId": "approval-a1"])
    #expect(future.kind == .unknown)
    #expect(future.link == .home)
    #expect(future.approvalId == nil)
    #expect(PushPayload(userInfo: ["v": 1, "kind": "result", "cardId": "approval-a1"]).approvalId == nil)
  }

  @Test func readsExplicitBodyExpiryAndClearPayloadsAndIdentifiesStaleDeliveredNotifications() {
    let now = Date(timeIntervalSince1970: 2_000)
    let clear = PushPayload(userInfo: [
      "aps": ["badge": 0, "content-available": 1],
      "v": 1, "kind": "clear",
      "clearedTags": ["t1"], "clearedCardIds": ["policy-1"], "clearedChatIds": ["c1"],
    ])
    #expect(clear.kind == .clear)
    #expect(clear.link == .home)
    #expect(clear.clearedCardIds == ["policy-1"])
    #expect(clear.clearedChatIds == ["c1"])

    let expired = PushPayload(userInfo: [
      "v": 1, "kind": "input", "botId": "b1", "chatId": "c1", "cardId": "policy-old",
      "body": "Approve transfer", "expiresAt": 1_500_000, "url": "/b/b1/c/c1?card=policy-old",
    ])
    let resolvedCard = PushPayload(userInfo: [
      "v": 1, "kind": "input", "botId": "b1", "chatId": "c1", "cardId": "policy-1",
      "body": "Send invoice", "url": "/b/b1/c/c1?card=policy-1",
    ])
    let stillActive = PushPayload(userInfo: [
      "v": 1, "kind": "input", "botId": "b1", "chatId": "c1", "cardId": "policy-2",
      "body": "Confirm train", "expiresAt": 2_500_000, "url": "/b/b1/c/c1?card=policy-2",
    ])
    let readResult = PushPayload(userInfo: [
      "v": 1, "kind": "result", "botId": "b1", "chatId": "c1", "tag": "t1",
      "body": "Booked your train", "url": "/b/b1/c/c1?card=message-42",
    ])
    let unreadResult = PushPayload(userInfo: [
      "v": 1, "kind": "result", "botId": "b2", "chatId": "c2", "tag": "t2",
      "body": "Summary ready", "url": "/b/b2/c/c2?card=message-7",
    ])

    #expect(stillActive.body == "Confirm train")
    #expect(expired.isExpired(now: now))
    #expect(!stillActive.isExpired(now: now))
    #expect(resolvedCard.matchesClear(tags: Set(clear.clearedTags), cardIds: Set(clear.clearedCardIds), chatIds: Set(clear.clearedChatIds)))
    #expect(readResult.matchesClear(tags: Set(clear.clearedTags), cardIds: Set(clear.clearedCardIds), chatIds: Set(clear.clearedChatIds)))

    let stale = PushPayload.staleIdentifiers(
      delivered: [
        ("n-expired", expired),
        ("n-resolved", resolvedCard),
        ("n-active", stillActive),
        ("n-read-result", readResult),
        ("n-unread-result", unreadResult),
      ],
      activeCards: ["policy-2"],
      unreadChats: ["c2"],
      waitingBots: ["b1"],
      now: now
    )
    #expect(Set(stale) == Set(["n-expired", "n-resolved", "n-read-result"]))

    let rich = PushPayload(userInfo: [
      "v": 1, "kind": "input", "botId": "b1", "chatId": "c1", "groupId": "g1",
      "cardId": "intent-1", "body": "Pick a train", "options": ["08:15", "09:30", "10:45", "ignored"],
      "imageUrl": "https://cdn.example/route.png", "url": "/b/b1/c/c1?card=intent-1",
    ])
    #expect(rich.groupId == "g1")
    #expect(rich.options == ["08:15", "09:30", "10:45"])
    #expect(rich.imageUrl?.absoluteString == "https://cdn.example/route.png")
    let unsafeImage = PushPayload(userInfo: ["v": 1, "kind": "result", "imageUrl": "http://insecure.example/x.png"])
    #expect(unsafeImage.imageUrl == nil)
  }
}

@Suite struct PushRegistrarTests {
  let target = PushTarget(platform: "ios", environment: "production", bundleId: "xyz.planetaryescape.Botroom", appBuild: "202611131200")
  let token = Data((0..<32).map { UInt8($0) })
  let otherToken = Data((0..<32).map { UInt8(255 - $0) })

  @Test func registersTheTokenAsHexAndKeepsTheRow() async throws {
    let server = ScriptedServer()
    server.on("POST /api/v1/devices", ScriptedServer.ok(#"{"id":"11111111-1111-4111-8111-111111111111","registeredAt":1}"#, status: 201))
    let records = DeviceRecordStore(base: temporaryFolder())
    let registrar = PushRegistrar(client: NotificationsClient(http: server), records: records, target: target)

    let result = await registrar.register(token: token, profile: profile, cookie: "tok")

    let body = server.json(try #require(server.requests("POST /api/v1/devices").first))
    #expect(body["token"] as? String == "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
    #expect(body["platform"] as? String == "ios")
    #expect(body["environment"] as? String == "production")
    #expect(body["bundleId"] as? String == "xyz.planetaryescape.Botroom")
    #expect(body["appBuild"] as? String == "202611131200")
    #expect(body["label"] == nil)
    #expect(try result.get().id == "11111111-1111-4111-8111-111111111111")
    #expect(records.load(partition: profile.partition)?.token == PushRegistrar.hex(token))
  }

  @Test func aChangedTokenRegistersTheNewRowThenRemovesTheOld() async throws {
    let server = ScriptedServer()
    server.on("POST /api/v1/devices", ScriptedServer.ok(#"{"id":"22222222-2222-4222-8222-222222222222","registeredAt":2}"#, status: 201))
    server.on("POST /api/v1/devices/remove", ScriptedServer.ok(#"{"removed":true}"#))
    let records = DeviceRecordStore(base: temporaryFolder())
    records.save(DeviceRecord(id: "11111111-1111-4111-8111-111111111111", token: PushRegistrar.hex(token)), partition: profile.partition)
    let registrar = PushRegistrar(client: NotificationsClient(http: server), records: records, target: target)

    _ = await registrar.register(token: otherToken, profile: profile, cookie: "tok")

    #expect(server.sent.map { $0.url?.path } == ["/api/v1/devices", "/api/v1/devices/remove"])
    #expect(server.json(server.sent[1])["id"] as? String == "11111111-1111-4111-8111-111111111111")
    #expect(records.load(partition: profile.partition)?.id == "22222222-2222-4222-8222-222222222222")
  }

  @Test func unregisterRemovesTheServerRowAndTheRecord() async {
    let server = ScriptedServer()
    server.on("POST /api/v1/devices/remove", .failure(.unreachable))
    let records = DeviceRecordStore(base: temporaryFolder())
    records.save(DeviceRecord(id: "11111111-1111-4111-8111-111111111111", token: "ab"), partition: profile.partition)
    let registrar = PushRegistrar(client: NotificationsClient(http: server), records: records, target: target)

    await registrar.unregister(profile: profile, cookie: "tok")

    #expect(server.requests("POST /api/v1/devices/remove").count == 1)
    #expect(records.load(partition: profile.partition) == nil)
  }
}

@Suite struct ApprovalAnswererTests {
  func answerer(_ server: ScriptedServer, ledger: AnswerLedger = AnswerLedger(base: temporaryFolder()), ids: [String] = ["op-1", "op-2"]) -> ApprovalAnswerer {
    let counter = Counter(ids)
    return ApprovalAnswerer(client: NotificationsClient(http: server), ledger: ledger, makeOperationId: { counter.next() })
  }

  @Test func runOnceDecidesWithTheCardsFingerprintAndRevisionAndNoDwell() async throws {
    let server = ScriptedServer()
    server.on("GET /api/v1/approvals/a1", ScriptedServer.approval("pending", updated: 42))
    server.on("POST /api/v1/approvals/a1/decision", ScriptedServer.receipt("approved"))

    let outcome = await answerer(server).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: profile, cookie: "tok")

    #expect(outcome == .settled)
    let read = try #require(server.requests("GET /api/v1/approvals/a1").first)
    #expect(read.timeoutInterval == ApprovalAnswerer.readTimeout)
    let body = server.json(try #require(server.requests("POST /api/v1/approvals/a1/decision").first))
    #expect(body["decision"] as? String == "allow")
    #expect(body["fingerprint"] as? String == "fp-1")
    #expect(body["expectedRevision"] as? Int == 42)
    #expect(body["operationId"] as? String == "op-1")
    #expect(body["dwellMs"] == nil)
  }

  @Test func aCardDecidedTheSameWayIsDoneAndOneDecidedOtherwiseFails() async {
    let same = ScriptedServer()
    same.on("GET /api/v1/approvals/a1", ScriptedServer.approval("denied", decision: "deny"))
    #expect(await answerer(same).answer(approvalId: "a1", card: "approval-a1", decision: .deny, profile: profile, cookie: "tok") == .settled)
    #expect(same.requests("POST /api/v1/approvals/a1/decision").isEmpty)

    let other = ScriptedServer()
    other.on("GET /api/v1/approvals/a1", ScriptedServer.approval("approved", decision: "allow"))
    #expect(await answerer(other).answer(approvalId: "a1", card: "approval-a1", decision: .deny, profile: profile, cookie: "tok") == .changed)

    let expired = ScriptedServer()
    expired.on("GET /api/v1/approvals/a1", ScriptedServer.approval("expired"))
    #expect(await answerer(expired).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: profile, cookie: "tok") == .expired)
  }

  @Test func anUnknownOutcomeSettlesOnlyFromTheCardsOwnState() async {
    let server = ScriptedServer()
    server.on("GET /api/v1/approvals/a1", ScriptedServer.approval("pending"), ScriptedServer.approval("approved", decision: "allow", updated: 8))
    server.on("POST /api/v1/approvals/a1/decision", .failure(.unreachable))

    #expect(await answerer(server).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: profile, cookie: "tok") == .settled)
    #expect(server.requests("POST /api/v1/approvals/a1/decision").count == 1)
  }

  @Test func aStillPendingCardFailsAndARepeatReusesTheOperation() async throws {
    let ledger = AnswerLedger(base: temporaryFolder())
    let server = ScriptedServer()
    server.on("GET /api/v1/approvals/a1", ScriptedServer.approval("pending"))
    server.on("POST /api/v1/approvals/a1/decision", ScriptedServer.receipt("pending"))

    #expect(await answerer(server, ledger: ledger).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: profile, cookie: "tok") == .failed)
    #expect(await answerer(server, ledger: ledger, ids: ["op-9"]).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: profile, cookie: "tok") == .failed)

    let ids = server.requests("POST /api/v1/approvals/a1/decision").map { server.json($0)["operationId"] as? String }
    #expect(ids == ["op-1", "op-1"])
  }

  @Test func aConflictFailsAndASignedOutServerSaysSo() async {
    let conflict = ScriptedServer()
    conflict.on("GET /api/v1/approvals/a1", ScriptedServer.approval("pending"), ScriptedServer.approval("pending", updated: 9))
    conflict.on("POST /api/v1/approvals/a1/decision", ScriptedServer.error(409, "idempotency_conflict"))
    #expect(await answerer(conflict).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: profile, cookie: "tok") == .changed)

    let signedOut = ScriptedServer()
    signedOut.on("GET /api/v1/approvals/a1", .result(FakeServer.authRequired))
    #expect(await answerer(signedOut).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: profile, cookie: "tok") == .signedOut)

    let offline = ScriptedServer()
    offline.on("GET /api/v1/approvals/a1", .failure(.offline))
    #expect(await answerer(offline).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: profile, cookie: "tok") == .failed)
  }
}

final class Counter: @unchecked Sendable {
  private var ids: [String]
  private let lock = NSLock()
  init(_ ids: [String]) { self.ids = ids }
  func next() -> String { lock.withLock { ids.count > 1 ? ids.removeFirst() : ids[0] } }
}

@MainActor
@Suite struct SignOutRemovesTheDeviceFirstTests {
  @Test func theHookRunsBeforeTheServerEndsTheSignIn() async throws {
    let server = FakeServer()
    server.replies = ["POST /api/auth/sign-in/email": FakeServer.signedIn, "GET /api/v1/capabilities": FakeServer.capabilities()]
    let store = AccountStore(auth: AuthClient(http: server), vault: MemorySessionVault(), profiles: MemoryProfileStore(), currentBuild: "202611130300",
                             allowLoopbackHTTP: false, rosterCache: RosterCache(base: temporaryFolder()))
    _ = await store.signIn(try BotroomAddress.parse("botroom.example.com"), email: "bk@example.com", password: "pw")
    guard case .needsPermission(let profile) = store.phase else { Issue.record("Missing permission request"); return }
    try await store.allowServices(for: profile)
    var order: [String] = []
    store.prepareSignOut = { _ in
      order.append("read device")
      return { cookie in await MainActor.run { order.append("remove device with \(cookie)") } }
    }
    store.didEnd = { _ in order.append("wiped") }

    let before = server.sent.count
    await store.signOut()

    #expect(order == ["read device", "wiped", "remove device with tok.sig"])
    #expect(server.sent[before...].map { $0.url?.path } == ["/api/auth/sign-out"])
  }
}

struct LiveActivityRegistrationTests {
  @Test func theServerGetsWhatItNeedsToEndTheActivity() async {
    let server = ScriptedServer()
    server.on("POST /api/v1/live-activities", ScriptedServer.ok(#"{"id":"activity-1"}"#))
    server.on("POST /api/v1/live-activities/end", ScriptedServer.ok(#"{"ended":true}"#))
    let client = NotificationsClient(http: server)
    let work = FollowedWork(botId: "b1", botName: "Butler", chatId: "c1", startedAt: Date(timeIntervalSince1970: 1_800_000_000))
    let saved = await client.registerLiveActivity(id: "activity-1", token: "abcd", environment: "production", work: work,
                                                  at: profile.address, cookie: "cookie")
    #expect(saved == .success("activity-1"))
    let body = server.json(server.requests("POST /api/v1/live-activities")[0])
    #expect(body["startedAt"] as? Int == 1_800_000_000_000)
    #expect(body["chatId"] as? String == "c1")
    #expect(body["token"] as? String == "abcd")
    #expect(await client.endLiveActivity(id: "activity-1", at: profile.address, cookie: "cookie") == .success(true))
  }
}

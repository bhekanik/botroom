import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct AdvancedTests {
  private static let secret = "brt_FIXTURE-not-a-real-token-aaaaaaaaaaaaaaaaaaaaa"
  private static let password = " correct horse battery staple "
  private let person = Account(id: "u1", name: "Alex", email: "alex@example.com")

  private func token(_ id: String, name: String = "My script", scopes: String = #""chat","read""#) -> String {
    #"{"id":"\#(id)","name":"\#(name)","scopes":[\#(scopes)],"bots":["pa","gone"],"created":1,"expires":2000000,"lastUsed":null,"expired":false}"#
  }

  private func make(_ lists: [[String]], made: TokenServer.Made = .ok(AdvancedTests.secret), user: String = "u1", signedOut: @escaping @MainActor () -> Void = {}) -> (AccessTokensStore, TokenServer) {
    let server = TokenServer(lists: lists, made: made, user: user)
    return (AccessTokensStore(ServiceFixtures.account(server, signedOut: signedOut)), server)
  }

  private func new(_ change: (inout NewAccessToken) -> Void = { _ in }) -> NewAccessToken {
    var token = NewAccessToken()
    token.name = " My script "
    change(&token)
    return token
  }

  @Test func aTokenIsShownOnceAndNeverKept() async throws {
    let (store, server) = make([[], [token("t1")]])
    await store.page.refresh()
    guard case .made(let made) = await store.make(new { $0.allBots = false; $0.chosen = ["pa"]; $0.days = 30 }, bots: ["pa", "b"], session: FreshSession()) else { Issue.record("Not made."); return }
    #expect(made.reveal() == Self.secret)
    #expect(await server.bodies.last == #"{"bots":["pa"],"days":30,"name":"My script","scopes":["chat","read"]}"#)
    #expect(!ServiceFixtures.held(by: store).contains(Self.secret) && !ServiceFixtures.words(store.page.value ?? []).contains(Self.secret) && !ServiceFixtures.words(made).contains(Self.secret))
    #expect(store.page.value?.map(\.id) == ["t1"])
    #expect(store.page.value?[0].line(["pa": "PA"], now: Date(timeIntervalSince1970: 1)).hasPrefix("Read and chat · PA · Never used · Expires ") == true)
  }

  @Test func aLostTokenIsFoundAndNotMadeAgain() async {
    let (store, server) = make([[token("t0")], [token("t0"), token("t1")]], made: .lost)
    await store.page.refresh()
    guard case .dropped = await store.make(new(), bots: [], session: FreshSession()) else { Issue.record("Made."); return }
    #expect(store.lostName == "My script" && !store.mustCheck)
    #expect(await server.posts("/api/v1/tokens") == 1)
    #expect(AccessTokensStore.lostWords("My script") == "Botroom made My script, but its value didn’t arrive. Revoke it and make another.")
  }

  @Test func aLostTokenThatWasNotMadeSaysSo() async {
    let (store, _) = make([[token("t0")]], made: .lost)
    await store.page.refresh()
    guard case .failed(let words) = await store.make(new(), bots: [], session: FreshSession()) else { Issue.record("No words."); return }
    #expect(words == "Botroom didn’t make the token. Try again." && store.lostName == nil && !store.mustCheck)
  }

  @Test func whenTheReadFailsTooNothingIsSentUntilItIsChecked() async {
    let (store, server) = make([[token("t0")], []], made: .lost)
    await store.page.refresh()
    await server.failReads(true)
    guard case .failed(let words) = await store.make(new(), bots: [], session: FreshSession()) else { Issue.record("No words."); return }
    #expect(words == ServicePage<[AccessToken]>.unconfirmed && store.mustCheck)
    guard case .dropped = await store.make(new(), bots: [], session: FreshSession()) else { Issue.record("Sent again."); return }
    #expect(await server.posts("/api/v1/tokens") == 1)
    await server.failReads(false)
    await server.show([token("t0"), token("t9")])
    await store.checkAgain()
    #expect(!store.mustCheck && store.lostName == "My script")
  }

  @Test func leavingTheAppWhileATokenIsMadeChecksBeforeAnother() async {
    let (store, server) = make([[token("t0")], [token("t0"), token("t1")]])
    await store.page.refresh()
    await server.whenMade { await store.suspend() }
    guard case .dropped = await store.make(new(), bots: [], session: FreshSession()) else { Issue.record("Not dropped."); return }
    #expect(store.mustCheck && !store.making)
    guard case .dropped = await store.make(new(), bots: [], session: FreshSession()) else { Issue.record("Sent again."); return }
    #expect(await server.posts("/api/v1/tokens") == 1)
    store.page.activate()
    await store.checkAgain()
    #expect(!store.mustCheck && store.lostName == "My script")
  }

  @Test func anOldSignInAsksForThePasswordAndUsesItOnce() async throws {
    let (store, server) = make([[]], made: .needsSignIn(AdvancedTests.secret))
    await store.page.refresh()
    #expect(await !store.signedInRecently())
    let session = FreshSession(), entry = SecretEntry()
    guard case .signInAgain = await store.make(new(), bots: [], session: session) else { Issue.record("Not asked."); return }
    entry["password"] = Self.password
    #expect(await store.signIn(person, entry: entry, session: session) == nil)
    #expect(entry.isEmpty)
    #expect(await server.bodies.contains { $0.contains(Self.password) })
    #expect(!ServiceFixtures.held(by: store).contains("battery") && !ServiceFixtures.words(session).contains("fresh-cookie"))
    guard case .made = await store.make(new(), bots: [], session: session) else { Issue.record("Not made."); return }
    #expect(await server.cookies("/api/v1/tokens") == ["fixture", "fresh-cookie"])
    await store.end(session)
    await store.end(session)
    #expect(await server.cookies("/api/auth/sign-out") == ["fresh-cookie"])
  }

  @Test func aPasswordForAnotherAccountIsRefusedAndItsSessionEnds() async {
    let (store, server) = make([[]], user: "u2")
    await store.page.refresh()
    let session = FreshSession(), entry = SecretEntry()
    entry["password"] = Self.password
    #expect(await store.signIn(person, entry: entry, session: session) == AccessTokensStore.otherAccount)
    #expect(await server.cookies("/api/auth/sign-out") == ["fresh-cookie"])
  }

  @Test func aSignInThatLandsAfterTheSheetClosedIsEnded() async {
    let (store, server) = make([[]])
    await store.page.refresh()
    let session = FreshSession(), entry = SecretEntry()
    entry["password"] = Self.password
    await store.end(session)
    #expect(await store.signIn(person, entry: entry, session: session) == nil)
    #expect(await server.cookies("/api/auth/sign-out") == ["fresh-cookie"])
  }

  @Test func anExpiredFreshSessionNeverSignsTheAppOut() async {
    var out = false
    let (store, _) = make([[]], made: .unauthorized) { out = true }
    await store.page.refresh()
    let session = FreshSession(), entry = SecretEntry()
    entry["password"] = Self.password
    _ = await store.signIn(person, entry: entry, session: session)
    guard case .signInAgain = await store.make(new(), bots: [], session: session) else { Issue.record("Not asked."); return }
    #expect(!out)
    guard case .dropped = await store.make(new(), bots: [], session: FreshSession()) else { Issue.record("Not dropped."); return }
    #expect(out)
  }

  @Test func revokingShowsWhyItFailed() async throws {
    let (store, server) = make([[token("t1")]])
    await store.page.refresh()
    let shown = try #require(store.page.value?.first)
    await server.refuseRevoke("Try later.")
    #expect(await !store.revoke(shown))
    #expect(store.revokeProblem(shown) == "Couldn’t revoke My script: Try later.")
  }

  @Test func activityReadsAsSentences() throws {
    let wire = SettingsServer.ok(#"""
    {"bots":[{"id":"pa","name":"PA"}],"chats":[{"id":"c1","botId":"pa"}],"activity":[
      {"id":5,"kind":"tool","text":"PA → message_bot → DevBot","created":1000,"chatId":"c1"},{"id":4,"kind":"tool","text":"PA → web_thing","created":"2026-12-01T10:00:00.000Z","chatId":null},
      {"id":3,"kind":"error","text":"Run model: timeout","created":1000,"chatId":"c1"},{"id":2,"kind":"bot","text":"Created PA","created":null,"chatId":null},{"id":1,"kind":"note","text":"Plain","created":1000,"chatId":null}]}
    """#)
    let value = try #require(AdvancedSnapshot.decode(wire.body, now: Date(timeIntervalSince1970: 130)))
    #expect(value.activity.map(\.words) == ["PA messaged DevBot", "PA used a tool", "A reply from PA failed: it ran out of time", "PA was created", "Plain"])
    #expect(value.activity[0].when == "2m ago" && value.activity[3].when == "" && value.log.contains("2026-12-01T10:00:00.000Z  tool  PA → web_thing"))
  }

  @Test func approvalNumbersUseTheWebsWords() throws {
    func wire(_ replies: Int, _ allowed: Int, _ shown: Int) -> Data {
      SettingsServer.ok(#"""
      {"metrics":{"window":{"since":0,"until":1,"days":28},"cardsPerMarkedReply":{"cards":3,"markedReplies":\#(replies),"rate":0.5,"target":0.1},"approval":[{"kind":"shell","allowed":\#(allowed),"denied":0,"rate":1}],
       "falsePositives":{"count":0,"reversedDenials":0,"revokedGrants":1,"decided":0,"rate":null,"target":0.2},"dwell":{"measured":2,"medianMs":2340,"underFloor":1,"shareUnderFloor":0.5,"floorMs":2000,"withoutDwell":1},
       "repeatAsks":{"count":1,"shown":\#(shown),"cardIds":["k1"]},"notes":["A note."]}}
      """#).body
    }
    #expect(ApprovalNumbers.decode(wire(0, 0, 0))?.rows.isEmpty == true)
    let value = try #require(ApprovalNumbers.decode(wire(1, 1, 2)))
    #expect(value.rows[0].help == "3 cards in 1 marked reply (50%). Target: under 10%." && value.rows[1].help == "Commands: 1 of 1 decided card allowed (100%). No target.")
    #expect(value.rows[2].help == ApprovalNumbers.empty && value.rows[3].help == "Median 2.3 seconds before deciding. 1 of 2 cards decided in under 2 seconds (50%). 1 card decided without a time. Target: most cards read for at least 2 seconds.")
    #expect(value.rows[4].help == "1 of 2 cards asked again for something a grant already covered. Target: 0. Card: k1." && value.notes == ["A note."])
  }
}

actor TokenServer: HTTPClient {
  enum Made: Sendable { case ok(String), lost, unauthorized, needsSignIn(String) }
  private var lists: [[String]]
  private let made: Made
  private let user: String
  private var failing = false
  private var refusal: String?
  private var onMade: (@Sendable () async -> Void)?
  private(set) var requests: [URLRequest] = []

  init(lists: [[String]], made: Made, user: String) { self.lists = lists; self.made = made; self.user = user }

  var bodies: [String] {
    requests.compactMap(\.httpBody).map { body in
      let object = (try? JSONSerialization.jsonObject(with: body)) ?? [:]
      return String(decoding: (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data(), as: UTF8.self)
    }
  }

  func posts(_ path: String) -> Int { requests.count { $0.httpMethod == "POST" && $0.url?.path == path } }
  func cookies(_ path: String) -> [String] {
    requests.filter { $0.httpMethod == "POST" && $0.url?.path == path }.map { String(($0.value(forHTTPHeaderField: "Cookie") ?? "").split(separator: "=").last ?? "") }
  }
  func failReads(_ on: Bool) { failing = on }
  func show(_ tokens: [String]) { lists = [tokens] }
  func refuseRevoke(_ words: String) { refusal = words }
  func whenMade(_ hook: @escaping @Sendable () async -> Void) { onMade = hook }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    let fresh = request.value(forHTTPHeaderField: "Cookie")?.hasSuffix("fresh-cookie") == true
    switch (request.httpMethod, request.url?.path) {
    case ("POST", "/api/v1/tokens"):
      await onMade?()
      switch made {
      case .lost: throw .unreachable
      case .unauthorized: return SettingsServer.unauthorized
      case .needsSignIn where !fresh: return SettingsServer.refusal("Sign in again to create a token.", status: 403)
      case .ok(let secret), .needsSignIn(let secret): return SettingsServer.ok(#"{"id":"t1","name":"My script","token":"\#(secret)"}"#)
      }
    case (_, "/api/v1/tokens"):
      if failing { throw .unreachable }
      let shown = lists.count > 1 ? lists.removeFirst() : lists.first ?? []
      return SettingsServer.ok(#"{"tokens":[\#(shown.joined(separator: ","))]}"#)
    case ("POST", "/api/auth/sign-in/email"):
      return HTTPResult(status: 200, headers: ["Set-Cookie": "__Secure-botroom.session_token=fresh-cookie; Path=/; Secure; HttpOnly"], body: Data(#"{"user":{"id":"\#(user)","name":"Alex","email":"alex@example.com"}}"#.utf8))
    case ("POST", "/api/auth/app-exchange"):
      guard request.value(forHTTPHeaderField: "Cookie") == nil, String(decoding: request.httpBody ?? Data(), as: UTF8.self).contains(#""code":"good""#) else {
        return HTTPResult(status: 400, headers: [:], body: Data(#"{"message":"This sign-in link has expired. Try again from the app."}"#.utf8))
      }
      return HTTPResult(status: 200, headers: ["Set-Cookie": "__Secure-botroom.session_token=fresh-cookie; Path=/; Secure; HttpOnly"], body: Data(#"{"user":{"id":"\#(user)","name":"Alex","email":"alex@example.com"}}"#.utf8))
    case ("POST", "/api/auth/sign-out"): return HTTPResult(status: 200, headers: [:], body: Data("{}".utf8))
    case ("POST", "/api/v1/tokens/t1/revoke"): return refusal.map { SettingsServer.refusal($0) } ?? SettingsServer.ok(#"{"revoked":true}"#)
    case (_, "/api/access"): return HTTPResult(status: 200, headers: [:], body: Data(#"{"user":{"name":"Alex"},"recentSignIn":false}"#.utf8))
    default: return ScriptedTranscripts.missing
    }
  }
}

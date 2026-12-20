import Foundation
import Testing
@testable import BotroomCore

final class FakeServer: HTTPClient, @unchecked Sendable {
  var replies: [String: HTTPResult] = [:]
  var failure: TransportFailure?
  private(set) var sent: [URLRequest] = []
  private let lock = NSLock()

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    lock.withLock { sent.append(request) }
    if let failure { throw failure }
    let key = (request.httpMethod ?? "GET") + " " + (request.url?.path ?? "")
    return replies[key] ?? HTTPResult(status: 404, headers: [:], body: Data())
  }

  static let authRequired = HTTPResult(status: 401, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Sign in to Botroom to continue.","retryable":false,"requestId":"r"}}"#.utf8))
  static func capabilities(minimumBuild: String? = nil) -> HTTPResult {
    let clients = minimumBuild.map { #","clients":{"apple":{"minimumBuild":\#($0)}}"# } ?? ""
    return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"contractVersion":"1","operations":["state.read"],"limits":{"messageCharacters":32000,"attachmentCount":4}\#(clients)},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
  }
  static let signedIn = HTTPResult(
    status: 200,
    headers: ["Set-Cookie": "__Secure-botroom.session_token=tok.sig; Path=/; HttpOnly; Secure; SameSite=Strict"],
    body: Data(#"{"redirect":false,"token":"tok","user":{"id":"u1","name":"Alex Morgan","email":"bk@example.com"}}"#.utf8))
}

@MainActor
@Suite struct AccountStoreTests {
  let address = try! BotroomAddress.parse("botroom.example.com")

  func store(_ server: FakeServer, vault: SessionVault = MemorySessionVault(), profiles: ProfileStore = MemoryProfileStore(), build: String = "202611130300") -> AccountStore {
    AccountStore(auth: AuthClient(http: server), vault: vault, profiles: profiles, currentBuild: build, allowLoopbackHTTP: false)
  }

  @Test func signInSendsOriginAndStoresTheCookie() async throws {
    let server = FakeServer()
    server.replies = ["POST /api/auth/sign-in/email": FakeServer.signedIn, "GET /api/v1/capabilities": FakeServer.capabilities()]
    let vault = MemorySessionVault()
    let store = store(server, vault: vault)
    let result = await store.signIn(address, email: " bk@example.com ", password: "secret-secret")
    #expect(result == .signedIn(Account(id: "u1", name: "Alex Morgan", email: "bk@example.com"), cookie: "tok.sig"))
    guard case .needsPermission(let profile) = store.phase else { Issue.record("Missing permission request"); return }
    #expect(store.currentProfile == nil)
    #expect(store.storedSignIn() == nil)
    #expect(store.sessionCookie() == nil)
    try await store.allowServices(for: profile)
    #expect(store.currentProfile?.account.name == "Alex Morgan")
    #expect(store.storedSignIn()?.cookie == "tok.sig")
    #expect(try vault.read(origin: address.originHeader, accountId: "u1") == "tok.sig")
    let signIn = server.sent.first { $0.url?.path == "/api/auth/sign-in/email" }
    #expect(signIn?.value(forHTTPHeaderField: "Origin") == "https://botroom.example.com")
    let capabilities = server.sent.first { $0.url?.path == "/api/v1/capabilities" }
    #expect(capabilities?.value(forHTTPHeaderField: "Origin") == nil)
    #expect(capabilities?.value(forHTTPHeaderField: "Cookie") == "__Secure-botroom.session_token=tok.sig")
  }

  @Test func a401EndsTheSignInAndKeepsTheAddress() async throws {
    let server = FakeServer()
    let vault = MemorySessionVault()
    try vault.write("tok.sig", origin: address.originHeader, accountId: "u1")
    let profiles = MemoryProfileStore(StoredProfiles(active: ConnectionProfile(address: address, account: Account(id: "u1", name: "BK", email: "bk@example.com")), lastAddress: address, allowServices: true))
    server.replies = ["GET /api/v1/capabilities": FakeServer.authRequired]
    let store = store(server, vault: vault, profiles: profiles)
    await store.launch()
    #expect(store.phase == .signedOut(notice: .sessionEnded))
    #expect(try vault.read(origin: address.originHeader, accountId: "u1") == nil)
    #expect(store.lastAddress == address)
    #expect(profiles.load().active == nil)
  }

  @Test func unreachableKeepsTheSignInAndSaysSo() async throws {
    let server = FakeServer()
    let vault = MemorySessionVault()
    try vault.write("tok.sig", origin: address.originHeader, accountId: "u1")
    let profile = ConnectionProfile(address: address, account: Account(id: "u1", name: "BK", email: "bk@example.com"))
    server.replies = ["GET /api/v1/capabilities": HTTPResult(status: 403, headers: [:], body: Data("Forbidden".utf8))]
    let store = store(server, vault: vault, profiles: MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address, allowServices: true)))
    await store.launch()
    #expect(store.phase == .signedIn(profile))
    #expect(store.connection == .unreachable)
  }

  @Test func anOlderBuildIsAskedToUpdate() async throws {
    let server = FakeServer()
    server.replies = ["POST /api/auth/sign-in/email": FakeServer.signedIn, "GET /api/v1/capabilities": FakeServer.capabilities(minimumBuild: "202612010000")]
    let store = store(server)
    _ = await store.signIn(address, email: "bk@example.com", password: "secret-secret")
    guard case .needsPermission(let profile) = store.phase else { Issue.record("Missing permission request"); return }
    try await store.allowServices(for: profile)
    guard case .updateRequired = store.phase else { Issue.record("expected updateRequired, got \(store.phase)"); return }
  }

  @Test func signOutPostsWithOriginAndWipesEvenWhenTheServerIsGone() async throws {
    let server = FakeServer()
    server.replies = ["POST /api/auth/sign-in/email": FakeServer.signedIn, "GET /api/v1/capabilities": FakeServer.capabilities()]
    let vault = MemorySessionVault()
    let store = store(server, vault: vault)
    _ = await store.signIn(address, email: "bk@example.com", password: "secret-secret")
    server.failure = .unreachable
    await store.signOut()
    #expect(store.phase == .signedOut(notice: nil))
    #expect(try vault.read(origin: address.originHeader, accountId: "u1") == nil)
    let signOut = server.sent.last
    #expect(signOut?.url?.path == "/api/auth/sign-out")
    #expect(signOut?.value(forHTTPHeaderField: "Origin") == "https://botroom.example.com")
  }

  @Test func probeTellsBotroomFromCaddy() async {
    let server = FakeServer()
    server.replies = ["GET /api/v1/capabilities": FakeServer.authRequired]
    #expect(await store(server).checkAddress("botroom.example.com") == .ok(address))
    server.replies = ["GET /api/v1/capabilities": HTTPResult(status: 403, headers: [:], body: Data("no".utf8))]
    #expect(await store(server).checkAddress("botroom.example.com") == .notBotroom)
    server.failure = .offline
    #expect(await store(server).checkAddress("botroom.example.com") == .offline)
    server.failure = .tlsFailure
    #expect(await store(server).checkAddress("botroom.example.com") == .tlsFailure)
  }

  @Test func thePermissionScreenReadsOnlyThisServersAvailableServices() async throws {
    let server = FakeServer()
    let profile = ConnectionProfile(address: address, account: Account(id: "one", name: "Jo", email: "jo@example.com"))
    let vault = MemorySessionVault()
    try vault.write("one.sig", origin: address.originHeader, accountId: profile.account.id)
    let profiles = MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address))
    let subject = store(server, vault: vault, profiles: profiles)
    let services = ["on", "ready", "off", "computer", "unknown"].map { state in
      #"{"id":"\#(state)","name":"Service","purpose":"Chat","receives":"Requests","dpa":{},"privacy":{},"group":"models","accounts":"everyone","allowed":true,"state":"\#(state)"}"#
    }.joined(separator: ",")
    let body = #"{"data":{"checked":"2026-12-01","groups":[],"runsOn":[],"services":[\#(services)],"technologies":[]},"meta":{"requestId":"r","contractVersion":"1"}}"#
    server.replies["GET /api/v1/outside-services"] = HTTPResult(status: 200, headers: [:], body: Data(body.utf8))
    await subject.launch()
    let recipients = await subject.serviceRecipients(for: profile)
    #expect(recipients?.map(\.id) == ["on", "ready", "unknown"])
    #expect(recipients?.filter(\.isReplyProvider).map(\.id) == ["on", "ready"])
    #expect(server.sent.count == 1)
    #expect(server.sent.first?.url == address.url("/api/v1/outside-services"))
    #expect(subject.storedSignIn() == nil)
    #expect(subject.currentProfile == nil)
    server.replies["GET /api/v1/outside-services"] = FakeServer.authRequired
    _ = await subject.serviceRecipients(for: profile)
    #expect(subject.phase == .signedOut(notice: .sessionEnded))
  }

  @Test func anUnverifiedOrExpiredSessionCannotOpenTheRoomAfterConsent() async throws {
    let server = FakeServer()
    let vault = MemorySessionVault()
    let profile = ConnectionProfile(address: address, account: Account(id: "one", name: "Jo", email: "jo@example.com"))
    try vault.write("one.sig", origin: address.originHeader, accountId: profile.account.id)
    let profiles = MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address))
    let subject = store(server, vault: vault, profiles: profiles)
    await subject.launch()
    server.replies["GET /api/v1/capabilities"] = HTTPResult(
      status: 503, headers: [:],
      body: Data(#"{"error":{"code":"unavailable","message":"Try again.","retryable":true,"requestId":"r"}}"#.utf8))
    await #expect(throws: AccountStore.PermissionFailure.self) { try await subject.allowServices(for: profile) }
    #expect(subject.phase == .needsPermission(profile))
    #expect(!profiles.load().allowsServices)
    #expect(subject.storedSignIn() == nil)
    server.replies["GET /api/v1/capabilities"] = FakeServer.authRequired
    try await subject.allowServices(for: profile)
    #expect(subject.phase == .signedOut(notice: .sessionEnded))
    #expect(profiles.load().active == nil)
    #expect(subject.storedSignIn() == nil)
  }

  @Test func aFailedPermissionSaveKeepsTheRoomClosedAndTheSessionIntact() async throws {
    let profile = ConnectionProfile(address: address, account: Account(id: "one", name: "Jo", email: "jo@example.com"))
    let server = FakeServer()
    server.replies = ["GET /api/v1/capabilities": FakeServer.capabilities()]
    let vault = MemorySessionVault()
    try vault.write("one.sig", origin: address.originHeader, accountId: profile.account.id)
    let profiles = FailingProfileStore(StoredProfiles(active: profile, lastAddress: address))
    let subject = store(server, vault: vault, profiles: profiles)
    await subject.launch()
    await #expect(throws: FailingProfileStore.DiskFull.self) { try await subject.allowServices(for: profile) }
    #expect(subject.phase == .needsPermission(profile))
    #expect(subject.sessionCookie() == nil)
    #expect(subject.storedSignIn() == nil)
    #expect(try vault.read(origin: address.originHeader, accountId: profile.account.id) == "one.sig")
    #expect(server.sent.map { $0.url?.path } == ["/api/v1/capabilities"])
  }

  @Test func aFailedShareUploadNeverSendsTheTextAlone() async {
    let profile = ConnectionProfile(address: address, account: Account(id: "one", name: "Jo", email: "jo@example.com"))
    let server = FakeServer()
    let desk = #"{"data":{"chatId":"desk","botId":"chosen"},"meta":{"contractVersion":"1","requestId":"00000000-0000-4000-8000-000000000001"}}"#
    server.replies["POST /api/v1/desks"] = HTTPResult(status: 200, headers: [:], body: Data(desk.utf8))
    let room = RoomStore(profile: profile, cookie: "one.sig", client: RosterClient(http: server), commands: CommandClient(http: server)) {}
    let id = CommandClient.newOperationId()
    let messageId = CommandClient.newOperationId()
    let source: AttachmentSource = { .success(PickedFile(name: "sample.txt", data: Data("example".utf8), origin: .file)) }
    for _ in 0..<2 {
      let chat = await room.sendQuickMessage(botId: "chosen", text: "Review the file", attachments: [(id, source)], operationId: messageId)
      #expect(chat == nil)
    }
    #expect(server.sent.compactMap { $0.url?.path } == ["/api/v1/desks", "/api/v1/chats/desk/attachments", "/api/v1/chats/desk/attachments"])
    for request in server.sent.dropFirst() {
      let query = request.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) }?.queryItems
      #expect(query?.first { $0.name == "operationId" }?.value == id)
      #expect(request.httpBody == Data("example".utf8))
      #expect(request.value(forHTTPHeaderField: "Content-Type") == "text/plain")
    }
    let invalid: AttachmentSource = { .success(PickedFile(name: "unreadable.png", data: Data("broken".utf8), origin: .photo)) }
    let dropped = await room.sendQuickMessage(botId: "chosen", text: "Review", attachments: [(id, invalid)])
    #expect(dropped == nil)
    #expect(server.sent.count == 3)
  }

  @Test func existingSessionWaitsForPermissionAndRemembersItOnlyForThisAccount() async throws {
    let server = FakeServer()
    server.replies = ["GET /api/v1/capabilities": FakeServer.capabilities()]
    let profile = ConnectionProfile(address: address, account: Account(id: "one", name: "Jo", email: "jo@example.com"))
    let profiles = MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address))
    let vault = MemorySessionVault()
    try vault.write("one.sig", origin: address.originHeader, accountId: profile.account.id)
    let subject = store(server, vault: vault, profiles: profiles)
    #expect(subject.storedSignIn() == nil)
    await subject.launch()
    #expect(subject.phase == .needsPermission(profile))
    #expect(subject.storedSignIn() == nil)
    #expect(subject.currentProfile == nil)
    #expect(server.sent.isEmpty)
    let other = ConnectionProfile(address: address, account: Account(id: "two", name: "Sam", email: "sam@example.com"))
    try await subject.allowServices(for: other)
    #expect(subject.phase == .needsPermission(profile))
    try await subject.allowServices(for: profile)
    let restored = store(server, vault: vault, profiles: profiles)
    #expect(restored.storedSignIn()?.profile == profile)
    await restored.launch()
    #expect(restored.currentProfile == profile)
    var changed = profiles.load()
    changed.active = other
    #expect(!changed.allowsServices)
    await restored.signOut()
    #expect(!profiles.load().allowsServices)
    try await restored.allowServices(for: profile)
    #expect(restored.currentProfile == nil)
  }

  @Test func unconfiguredServerOnlyGetsAnAccessCheck() async {
    let server = FakeServer()
    server.replies = [
      "GET /api/access": HTTPResult(
        status: 200,
        headers: [:],
        body: Data(#"{"user":null,"setupRequired":true,"setup":true,"setupMode":"local"}"#.utf8)
      ),
    ]
    let subject = store(server)
    let access = await subject.accessStatus(address)
    #expect(access?.setup == true)
    #expect(access?.setupMode == .local)
    #expect(server.sent.count == 1)
    #expect(server.sent.first?.value(forHTTPHeaderField: "x-botroom-setup-token") == nil)
    #expect(subject.currentProfile == nil)
  }

  @Test func accessStatusDecodesAllSetupModesAndHandlesMissingMode() async {
    let server = FakeServer()
    let store = store(server)
    let pairs: [(String?, AuthClient.SetupMode?)] = [
      ("token", .token),
      ("tailscale", .tailscale),
      ("local", .local),
      ("disabled", .disabled),
      ("future-mode", nil),
      (nil, nil),
    ]
    for (raw, expected) in pairs {
      let modeField = raw.map { #","setupMode":"\#($0)""# } ?? ""
      server.replies = [
        "GET /api/access": HTTPResult(
          status: 200,
          headers: [:],
          body: Data(#"{"user":null,"setupRequired":true,"setup":false\#(modeField),"setupEmail":null}"#.utf8)
        ),
      ]
      let info = await store.accessStatus(address)
      #expect(info == AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: expected))
    }
  }

  @Test func switchServerClearsLastAddressAndDeepLinksRespectSignedInState() async throws {
    let server = FakeServer()
    server.replies = ["POST /api/auth/sign-in/email": FakeServer.signedIn, "GET /api/v1/capabilities": FakeServer.capabilities(), "POST /api/auth/sign-out": HTTPResult(status: 200, headers: [:], body: Data("{}".utf8))]
    let profiles = MemoryProfileStore()
    let store = store(server, profiles: profiles)

    let connectURL = URL(string: "botroom://connect?server=https://other.example.com")!
    #expect(store.receiveConnectLink(connectURL))
    #expect(store.pendingConnectAddress?.originHeader == "https://other.example.com")
    #expect(store.consumePendingConnectAddress()?.originHeader == "https://other.example.com")
    #expect(store.pendingConnectAddress == nil)

    _ = await store.signIn(address, email: "bk@example.com", password: "secret-secret")
    #expect(store.lastAddress == address)

    #expect(store.receiveConnectLink(URL(string: "botroom://connect?server=https://botroom.example.com")!))
    #expect(store.pendingServerSwitch == nil)

    #expect(store.receiveConnectLink(connectURL))
    #expect(store.pendingServerSwitch?.originHeader == "https://other.example.com")
    await store.confirmPendingServerSwitch()
    #expect(store.phase == .signedOut(notice: nil))
    #expect(store.lastAddress == nil)
    #expect(profiles.load().lastAddress == nil)
    #expect(store.pendingConnectAddress?.originHeader == "https://other.example.com")
  }
}

@MainActor
@Suite struct ReviewFindingTests {
  let address = try! BotroomAddress.parse("botroom.example.com")

  @Test func anHTMLPageIsNotBotroom() async {
    let server = FakeServer()
    server.replies = ["GET /api/v1/capabilities": HTTPResult(status: 200, headers: [:], body: Data("<html>Welcome</html>".utf8))]
    let store = AccountStore(auth: AuthClient(http: server), vault: MemorySessionVault(), profiles: MemoryProfileStore(), currentBuild: "1", allowLoopbackHTTP: false)
    #expect(await store.checkAddress("botroom.example.com") == .notBotroom)
  }

  @Test func aLateRefreshCannotUndoSignOut() async throws {
    let server = SlowCapabilities()
    let vault = MemorySessionVault()
    try vault.write("tok", origin: address.originHeader, accountId: "u1")
    let profile = ConnectionProfile(address: address, account: Account(id: "u1", name: "BK", email: "bk@example.com"))
    let store = AccountStore(auth: AuthClient(http: server), vault: vault, profiles: MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address, allowServices: true)), currentBuild: "1", allowLoopbackHTTP: false)
    let launching = Task { await store.launch() }
    await server.waitForRequest()
    await store.signOut()
    server.release()
    await launching.value
    #expect(store.phase == .signedOut(notice: nil))
  }

  @Test func aFailedProfileSaveLeavesNoCookie() async throws {
    let server = FakeServer()
    server.replies = ["POST /api/auth/sign-in/email": FakeServer.signedIn, "GET /api/v1/capabilities": FakeServer.capabilities()]
    let vault = MemorySessionVault()
    let store = AccountStore(auth: AuthClient(http: server), vault: vault, profiles: FailingProfileStore(), currentBuild: "1", allowLoopbackHTTP: false)
    let result = await store.signIn(address, email: "bk@example.com", password: "secret-secret")
    guard case .refused = result else { Issue.record("expected refused, got \(result)"); return }
    #expect(try vault.read(origin: address.originHeader, accountId: "u1") == nil)
  }
}

final class FailingProfileStore: ProfileStore, @unchecked Sendable {
  struct DiskFull: Error {}
  private let profiles: StoredProfiles
  init(_ profiles: StoredProfiles = StoredProfiles()) { self.profiles = profiles }
  func load() -> StoredProfiles { profiles }
  func save(_ profiles: StoredProfiles) throws { throw DiskFull() }
}

final class SlowCapabilities: HTTPClient, @unchecked Sendable {
  private let lock = NSLock()
  private var arrived: CheckedContinuation<Void, Never>?
  private var gate: CheckedContinuation<Void, Never>?
  private var didArrive = false

  func waitForRequest() async {
    await withCheckedContinuation { continuation in
      lock.withLock { if didArrive { continuation.resume() } else { arrived = continuation } }
    }
  }

  func release() { lock.withLock { gate?.resume(); gate = nil } }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/auth/sign-out" { return HTTPResult(status: 200, headers: [:], body: Data("{}".utf8)) }
    await withCheckedContinuation { continuation in
      lock.withLock {
        gate = continuation
        didArrive = true
        arrived?.resume()
        arrived = nil
      }
    }
    return FakeServer.capabilities()
  }
}

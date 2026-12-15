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
    #expect(store.currentProfile?.account.name == "Alex Morgan")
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
    let profiles = MemoryProfileStore(StoredProfiles(active: ConnectionProfile(address: address, account: Account(id: "u1", name: "BK", email: "bk@example.com")), lastAddress: address))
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
    let store = store(server, vault: vault, profiles: MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address)))
    await store.launch()
    #expect(store.phase == .signedIn(profile))
    #expect(store.connection == .unreachable)
  }

  @Test func anOlderBuildIsAskedToUpdate() async throws {
    let server = FakeServer()
    server.replies = ["POST /api/auth/sign-in/email": FakeServer.signedIn, "GET /api/v1/capabilities": FakeServer.capabilities(minimumBuild: "202612010000")]
    let store = store(server)
    _ = await store.signIn(address, email: "bk@example.com", password: "secret-secret")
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

  @Test func accessStatusDecodesSetupModeAndRegisterCreatesFirstAccount() async throws {
    let server = FakeServer()
    server.replies = [
      "GET /api/access": HTTPResult(
        status: 200,
        headers: [:],
        body: Data(#"{"user":null,"setupRequired":true,"setup":true,"setupMode":"local","setupEmail":null}"#.utf8)
      ),
      "POST /api/access/register": FakeServer.signedIn,
      "GET /api/v1/capabilities": FakeServer.capabilities(),
    ]
    let vault = MemorySessionVault()
    let store = store(server, vault: vault)
    let access = await store.accessStatus(address)
    #expect(access == AuthClient.AccessInfo(setupRequired: true, setup: true, setupMode: .local, setupEmail: nil))
    let result = await store.register(address, name: "Alex Morgan", email: " bk@example.com ", password: "secret-secret-12")
    #expect(result == .signedIn(Account(id: "u1", name: "Alex Morgan", email: "bk@example.com"), cookie: "tok.sig"))
    #expect(store.currentProfile?.account.email == "bk@example.com")
    #expect(try vault.read(origin: address.originHeader, accountId: "u1") == "tok.sig")
    let register = server.sent.first { $0.url?.path == "/api/access/register" }
    #expect(register?.value(forHTTPHeaderField: "Origin") == "https://botroom.example.com")
    let body = try #require(register?.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: String] })
    #expect(body["email"] == "bk@example.com")
    #expect(body["name"] == "Alex Morgan")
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
      #expect(info == AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: expected, setupEmail: nil))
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
    let store = AccountStore(auth: AuthClient(http: server), vault: vault, profiles: MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address)), currentBuild: "1", allowLoopbackHTTP: false)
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
  func load() -> StoredProfiles { StoredProfiles() }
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

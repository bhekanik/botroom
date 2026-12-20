import Foundation
import Testing
@testable import BotroomCore

actor CountingStream: LiveStream {
  private(set) var started = 0
  private(set) var stopped = 0
  func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) { started += 1 }
  func stop() { stopped += 1 }
}

final class StreamLog: @unchecked Sendable {
  private let lock = NSLock()
  private var opened: [CountingStream] = []
  var all: [CountingStream] { lock.withLock { opened } }
  func open() -> CountingStream { lock.withLock { let stream = CountingStream(); opened.append(stream); return stream } }
}

@MainActor
@Suite struct RoomHubTests {
  let address = try! BotroomAddress.parse("botroom.example.com")
  var bk: Account { Account(id: "u1", name: "Alex Morgan", email: "bk@example.com") }

  func setUp(signedIn account: Account? = nil) throws -> (AccountStore, RoomHub, FakeServer, () -> [CountingStream]) {
    let server = FakeServer()
    server.replies = [
      "GET /api/v1/capabilities": FakeServer.capabilities(),
      "POST /api/auth/sign-in/email": FakeServer.signedIn,
      "GET /api/v1/state": RoomStoreTests.state(#"{"id":"b1","name":"ButlerBot"}"#),
    ]
    let vault = MemorySessionVault()
    var stored = StoredProfiles()
    if let account {
      try vault.write("tok.sig", origin: address.originHeader, accountId: account.id)
      stored = StoredProfiles(active: ConnectionProfile(address: address, account: account), lastAddress: address, allowServices: true)
    }
    let store = AccountStore(auth: AuthClient(http: server), vault: vault, profiles: MemoryProfileStore(stored),
                             currentBuild: "202611130300", allowLoopbackHTTP: false)
    let cacheBase = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let log = StreamLog()
    let hub = RoomHub(account: store) { [store] profile, cookie in
      RoomStore(profile: profile, cookie: cookie, client: RosterClient(http: server), cache: RosterCache(base: cacheBase),
                isCurrent: { store.currentProfile == profile },
                openStream: { _, _ in log.open() }) { store.sessionEnded(for: profile) }
    }
    return (store, hub, server, { log.all })
  }

  @Test func oneAccountHasOneRoomAndOneStream() async throws {
    let (account, hub, _, streams) = try setUp(signedIn: bk)
    await account.launch()
    await hub.sync()
    let room = try #require(hub.room)
    await hub.sync()
    let profile = try #require(account.currentProfile)
    #expect(hub.room(for: profile) === room)
    #expect(room.bots.map(\.name) == ["ButlerBot"])
    #expect(streams().count == 1)
    #expect(await streams()[0].started == 1)
  }

  @Test func signingOutStopsTheStreamAndDropsTheRoom() async throws {
    let (account, hub, _, streams) = try setUp(signedIn: bk)
    await account.launch()
    await hub.sync()
    await account.signOut()
    await hub.sync()
    #expect(hub.room == nil)
    #expect(await streams()[0].stopped == 1)
  }

  @Test(arguments: [false, true])
  func sameAccountReloginDuringStartupGetsAFreshUsableRoom(explicitSignOut: Bool) async throws {
    let server = FakeServer()
    server.replies = ["GET /api/v1/capabilities": FakeServer.capabilities(),
                      "POST /api/auth/sign-in/email": FakeServer.signedIn,
                      "GET /api/v1/state": RoomStoreTests.state(#"{"id":"b1","name":"ButlerBot"}"#)]
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let account = AccountStore(auth: AuthClient(http: server), vault: MemorySessionVault(), profiles: MemoryProfileStore(),
                               currentBuild: "202611130300", allowLoopbackHTTP: false, rosterCache: RosterCache(base: base))
    _ = await account.signIn(address, email: "bk@example.com", password: "pw")
    guard case .needsPermission(let initialProfile) = account.phase else { Issue.record("Missing permission request"); return }
    try await account.allowServices(for: initialProfile)
    let held = HeldCommand()
    let streams = StreamLog()
    var first = true
    let hub = RoomHub(account: account) { profile, cookie in
      let http: any HTTPClient = first ? held : server
      first = false
      return RoomStore(profile: profile, cookie: cookie, client: RosterClient(http: http), cache: RosterCache(base: base),
                       openStream: { _, _ in streams.open() }, storageBase: base, onSignedOut: {})
    }
    let starting = Task { await hub.sync() }
    await held.waitForRequest()
    let old = try #require(hub.room)
    let oldComposer = old.composer(forBot: "b1")
    oldComposer.draft = "old"
    if explicitSignOut { await account.signOut() } else { account.sessionEnded(for: initialProfile) }
    #expect(hub.room == nil)
    _ = await account.signIn(address, email: "bk@example.com", password: "pw")
    #expect(hub.ensureRoomForCall() == nil)
    try await account.allowServices(for: initialProfile)
    await held.release(.success(RoomStoreTests.state(#"{"id":"b1","name":"ButlerBot"}"#)))
    await starting.value
    let current = try #require(hub.room)
    #expect(account.currentProfile == initialProfile)
    #expect(current !== old)
    #expect(!oldComposer.canSend(connected: true))
    let composer = current.composer(forBot: "b1")
    composer.draft = "new"
    #expect(composer.canSend(connected: true))
    #expect(streams.all.count == 1)
    #expect(await streams.all.first?.started == 1)
    await account.signOut()
    await hub.sync()
  }

  @Test func aNewAccountGetsItsOwnRoom() async throws {
    let (account, hub, _, streams) = try setUp(signedIn: Account(id: "u0", name: "Old", email: "old@example.com"))
    await account.launch()
    await hub.sync()
    let first = try #require(hub.room)
    _ = await account.signIn(address, email: "bk@example.com", password: "secret-secret")
    guard case .needsPermission(let next) = account.phase else { Issue.record("Missing permission request"); return }
    #expect(hub.ensureRoomForCall() == nil)
    await hub.sync()
    #expect(hub.room == nil)
    #expect(streams().count == 1)
    try await account.allowServices(for: next)
    await hub.sync()
    let second = try #require(hub.room)
    #expect(first !== second)
    #expect(second.profile.account.id == "u1")
    #expect(hub.room(for: first.profile) == nil)
    #expect(await streams()[0].stopped == 1)
    #expect(streams().count == 2)
  }

  @Test func ensureRoomForCallHydratesColdLaunchAndSyncKeepsSameRoom() async throws {
    let (account, hub, _, streams) = try setUp(signedIn: bk)
    #expect(account.phase == .launching)
    #expect(hub.room == nil)
    let callRoom = try #require(hub.ensureRoomForCall())
    #expect(hub.room === callRoom)
    #expect(account.currentProfile == callRoom.profile)
    #expect(streams().isEmpty)
    await account.launch()
    await hub.sync()
    #expect(hub.room === callRoom)
    #expect(streams().count == 1)
    #expect(await streams()[0].started == 1)
  }

  @Test func theUpdateGateHasNoRoom() async throws {
    let (account, hub, server, streams) = try setUp(signedIn: bk)
    server.replies["GET /api/v1/capabilities"] = FakeServer.capabilities(minimumBuild: "209901010000")
    await account.launch()
    await hub.sync()
    #expect(hub.room == nil)
    #expect(streams().isEmpty)
  }

  private func until(_ condition: () -> Bool) async throws {
    for _ in 0..<200 where !condition() { try await Task.sleep(for: .milliseconds(10)) }
    #expect(condition())
  }
}

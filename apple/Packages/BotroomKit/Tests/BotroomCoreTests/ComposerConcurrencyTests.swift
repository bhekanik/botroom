import Foundation
import Testing
@testable import BotroomCore

actor HeldCommand: HTTPClient {
  private var waiting: CheckedContinuation<Result<HTTPResult, TransportFailure>, Never>?
  private var arrived: CheckedContinuation<Void, Never>?
  private(set) var requests: [URLRequest] = []

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/attention" { return ScriptedTranscripts.missing }
    requests.append(request)
    let answer = await withCheckedContinuation { continuation in
      waiting = continuation
      arrived?.resume()
      arrived = nil
    }
    return try answer.get()
  }
  func waitForRequest() async {
    if waiting != nil { return }
    await withCheckedContinuation { arrived = $0 }
  }
  func release(_ answer: Result<HTTPResult, TransportFailure>) {
    waiting?.resume(returning: answer)
    waiting = nil
  }
  func body() -> Data { requests.last?.httpBody ?? Data() }
}

@MainActor
private final class ComposerLifetime { var current = true; var ended = false }

@MainActor
@Suite struct ComposerConcurrencyTests {
  private func make(_ http: HeldCommand, base: URL, lifetime: ComposerLifetime, partition: String = "p") -> ComposerStore {
    ComposerStore(botId: "b", address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: partition,
                  client: CommandClient(http: http), storageBase: base, chatId: { "c" }, openChat: { nil }, window: { nil },
                  isCurrent: { lifetime.current }, onSignedOut: { lifetime.ended = true })
  }

  @Test func aSecondPressDuringTheFirstPostDoesNotSendAgain() async {
    let http = HeldCommand(), life = ComposerLifetime()
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let composer = make(http, base: base, lifetime: life)
    composer.draft = "first"
    let sending = Task { await composer.send(working: false) }
    await http.waitForRequest()
    composer.draft = "second"
    await composer.send(working: true)
    #expect(composer.composerSendCount == 1 && composer.sendCount == 1)
    #expect(await http.requests.count == 1)
    let id = ComposerFixture.operationId(in: await http.body())
    await http.release(ScriptedCommands.receipt(id))
    await sending.value
    #expect(composer.draft == "second")
    #expect(!composer.busy)
    composer.invalidate()
  }

  @Test func aLate401CannotEndANewerSignInOrRecreateTheWipedPartition() async {
    let http = HeldCommand(), life = ComposerLifetime()
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let composer = make(http, base: base, lifetime: life)
    composer.draft = "first"
    let sending = Task { await composer.send(working: false) }
    await http.waitForRequest()
    composer.draft = "typing during send"
    life.current = false
    composer.invalidate()
    RosterCache(base: base).wipe(partition: "p")
    await http.release(ScriptedCommands.error(401, "auth_required"))
    await sending.value
    composer.flushDraft()
    try? await Task.sleep(for: .milliseconds(350))
    #expect(!life.ended)
    #expect(!FileManager.default.fileExists(atPath: base.appending(path: "p").path))
  }

  @Test func aRefusalPreservesBothTheNewDraftAndTheOriginalWords() async {
    let http = HeldCommand(), life = ComposerLifetime()
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let composer = make(http, base: base, lifetime: life)
    composer.draft = "first"
    let sending = Task { await composer.send(working: false) }
    await http.waitForRequest()
    composer.draft = "second"
    await http.release(ScriptedCommands.error(422, "invalid_input"))
    await sending.value
    #expect(composer.draft == "second")
    #expect(composer.recoverable.map(\.text) == ["first"])
    composer.invalidate()
  }

  @Test func aRecentSendIsCheckedAfterTheGraceInsteadOfBeingForgotten() async throws {
    let fixture = ComposerFixture()
    let now = Date.now
    var entry = PendingOperation(id: CommandClient.newOperationId(), kind: .chatSubmit, target: "c",
                                 body: CommandClient.submitBody(operationId: CommandClient.newOperationId(), text: "waiting"),
                                 state: .sent, botId: "bot-1")
    entry.lastAttemptAt = now.addingTimeInterval(-34.9)
    try fixture.ledger.upsert(entry)
    fixture.http.replies["GET operation"] = [ScriptedCommands.error(404, "not_found")]
    let composer = fixture.make()
    await composer.recover(now: now)
    #expect(composer.recovering)
    composer.draft = "waiting"
    #expect(!composer.canSend(connected: true))
    for _ in 0..<100 {
      if fixture.http.count("GET operation") == 1, !composer.recovering { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(fixture.http.count("GET operation") == 1)
    #expect(fixture.http.count("POST messages") == 0)
    #expect(!composer.recovering)
    #expect(composer.notice == .notLanded)
    composer.invalidate()
  }

  @Test func anUnknownOutcomeCannotBecomeANewSendWhenTheDraftChanges() async {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = "first"
    await composer.send(working: false)
    composer.draft = "second"
    #expect(!composer.canSend(connected: true))
    await composer.send(working: false)
    #expect(fixture.http.count("POST messages") == 1)
    #expect(composer.recoverable.map(\.text) == ["first"])
    composer.invalidate()
  }

  @Test func draftsAndOperationsStayInTheirOwnAccount() async {
    let http = HeldCommand(), life = ComposerLifetime()
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let first = make(http, base: base, lifetime: life)
    first.draft = "private draft"
    first.flushDraft()
    let second = make(http, base: base, lifetime: life, partition: "other")
    #expect(second.draft.isEmpty)
    #expect(second.recoverable.isEmpty)
    first.invalidate()
    second.invalidate()
  }
}

@MainActor
@Suite struct ComposerAccountEndTests {
  @Test(arguments: [false, true])
  func expiryKeepsUnflushedDraftsAndSignOutDeletesThem(explicitSignOut: Bool) async throws {
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let address = try BotroomAddress.parse("https://botroom.example")
    let profile = ConnectionProfile(address: address, account: Account(id: "u", name: "BK", email: "bk@example.com"))
    let vault = MemorySessionVault()
    try vault.write("c", origin: address.originHeader, accountId: "u")
    let http = FakeServer()
    http.replies["GET /api/v1/capabilities"] = FakeServer.capabilities()
    let account = AccountStore(auth: AuthClient(http: http), vault: vault,
                               profiles: MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address, allowServices: true)),
                               currentBuild: "202611130300", allowLoopbackHTTP: false, rosterCache: RosterCache(base: base))
    await account.launch()
    let hub = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, client: RosterClient(http: http), cache: RosterCache(base: base),
                isCurrent: { account.currentProfile == profile && account.sessionCookie() == cookie },
                openStream: { _, _ in CountingStream() }, storageBase: base) { account.sessionEnded(for: profile) }
    }
    await hub.sync()
    let room = try #require(hub.room)
    let composer = room.composer(forBot: "b")
    composer.draft = "Not yet flushed"
    if explicitSignOut { await account.signOut() }
    else { account.sessionEnded(for: profile) }
    #expect(DraftStore(partition: profile.partition, base: base).load(botId: "b") == (explicitSignOut ? "" : "Not yet flushed"))
    composer.flushDraft()
    try await Task.sleep(for: .milliseconds(350))
    #expect(DraftStore(partition: profile.partition, base: base).load(botId: "b") == (explicitSignOut ? "" : "Not yet flushed"))
    await hub.sync()
  }
}

@MainActor
@Suite struct ComposerIdentityTests {

  @Test func aCorruptLedgerCannotBeReplacedByANewSend() async throws {
    let fixture = ComposerFixture()
    let folder = fixture.base.appending(path: "p")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let original = Data("broken ledger".utf8)
    try original.write(to: folder.appending(path: "operations.json"))
    let composer = fixture.make()
    composer.draft = "keep this"
    await composer.send(working: false)
    #expect(composer.draft == "keep this")
    #expect(composer.notice == .couldntSend)
    #expect(fixture.http.count("POST messages") == 0)
    #expect(try Data(contentsOf: folder.appending(path: "operations.json")) == original)
    composer.invalidate()
  }
}

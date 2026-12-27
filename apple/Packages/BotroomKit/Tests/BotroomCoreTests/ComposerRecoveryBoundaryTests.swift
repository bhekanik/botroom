import Foundation
import Testing
@testable import BotroomCore

struct HeldRoute: HTTPClient {
  let route: String
  let held: HeldCommand
  let rest: ScriptedCommands

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if ScriptedCommands.route(request) == route { return try await held.send(request) }
    return try await rest.send(request)
  }
}

@MainActor
@Suite struct ComposerRecoveryBoundaryTests {
  private let failed = TranscriptMessage(id: "failed", entryId: "failed", speaker: .bot, text: "", failure: "Unavailable", runId: "failed-run")

  @Test(arguments: [PendingOperation.State.sent, .unknown])
  func restoredUnresolvedSubmitsBlockCommandsBeforeRecoveryStarts(_ state: PendingOperation.State) async throws {
    let fixture = ComposerFixture(), id = CommandClient.newOperationId()
    try fixture.ledger.upsert(PendingOperation(id: id, kind: .chatSubmit, target: "10779.0",
                                             body: CommandClient.submitBody(operationId: id, text: "Unresolved"), state: state, botId: "bot-1"))
    let composer = fixture.make(window: { ComposerFixture.window([failed]) })
    defer { composer.invalidate() }
    composer.draft = "New work"
    #expect(!composer.canSend(connected: true))
    #expect(!composer.replyRetry.canRetry(failed))
    await composer.replyRetry.retry(failed)
    await composer.send(working: false)
    #expect(fixture.http.count("POST retry") == 0)
    #expect(fixture.http.count("POST messages") == 0)
  }

  @Test func retryCannotPostWhileASubmitOutcomeIsUnknown() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make(window: { ComposerFixture.window([failed]) })
    defer { composer.invalidate() }
    composer.draft = "New work"
    await composer.send(working: false)
    let unresolved = try #require(composer.recoverable.first { $0.state == .unknown })
    #expect(!composer.replyRetry.canRetry(failed))
    await composer.replyRetry.retry(failed)
    #expect(fixture.http.count("POST retry") == 0)

    fixture.http.replies["GET operation"] = [ScriptedCommands.error(404, "not_found")]
    await composer.check(unresolved.id)
    #expect(composer.replyRetry.canRetry(failed))
    await composer.replyRetry.retry(failed)
    #expect(fixture.http.count("POST retry") == 1)
  }

  @Test(arguments: [false, true])
  func recoveringASendPreservesANewDraftWithIdenticalWords(relogin: Bool) async throws {
    let fixture = ComposerFixture(), held = HeldCommand()
    func make() throws -> ComposerStore {
      ComposerStore(botId: "bot-1", address: try BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: "p",
                    client: CommandClient(http: held), storageBase: fixture.base, chatId: { "10779.0" }, openChat: { nil }, window: { nil })
    }
    var composer = try make()
    composer.draft = "Continue."
    let sending = Task { [composer] in await composer.send(working: false) }
    await held.waitForRequest()
    let id = ComposerFixture.operationId(in: await held.body())
    composer.draft = "Continue."
    composer.flushDraft()
    if relogin { composer.invalidate() }
    await held.release(.failure(.unreachable))
    if relogin {
      await sending.value
      composer = try make()
    }
    let recovering = Task { [composer] in
      if relogin { await composer.recover(now: .now.addingTimeInterval(40)) }
      else { await sending.value }
    }
    await held.waitForRequest()
    await held.release(ScriptedCommands.receipt(id, execution: "succeeded"))
    await recovering.value
    #expect(composer.draft == "Continue.")
    #expect(DraftStore(partition: "p", base: fixture.base).load(botId: "bot-1") == "Continue.")
    #expect(await held.requests.count == 2)
    composer.invalidate()
  }

  private static func fail(_ fixture: ComposerFixture, landing state: PendingOperation.State) {
    if state == .notAccepted { fixture.http.replies["GET operation"] = [ScriptedCommands.error(404, "not_found", "Operation not found.")] }
  }

  @Test(arguments: [PendingOperation.State.notAccepted, .unknown])
  func aDismissedMessageStaysGoneAndNeverPostsAgain(_ state: PendingOperation.State) async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = "Book it"
    Self.fail(fixture, landing: state)
    await composer.send(working: false)
    composer.draft = ""
    let entry = try #require(composer.recoverable.first)
    #expect(entry.state == state)
    composer.discard(entry.id)
    #expect(composer.recoverable.isEmpty)
    #expect(composer.notice == nil)
    #expect(composer.canSendAgain(connected: true))
    composer.flushDraft()
    composer.invalidate()
    let relaunched = fixture.make()
    defer { relaunched.invalidate() }
    await relaunched.recover()
    #expect(relaunched.recoverable.isEmpty)
    #expect(relaunched.draft.isEmpty)
    #expect(relaunched.outgoing.isEmpty)
    #expect(fixture.http.count("POST messages") == 1)
  }

  @Test func dismissingKeepsTheWordsInTheBoxAndTheirNextSendIsANewMessage() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = "Book it"
    Self.fail(fixture, landing: .notAccepted)
    await composer.send(working: false)
    composer.discard(try #require(composer.recoverable.first).id)
    #expect(composer.draft == "Book it")
    #expect(try #require(DraftStore(partition: "p", base: fixture.base).loadDraft(botId: "bot-1")).restoredFromOperationId == nil)
    fixture.http.replies["GET operation"] = [ScriptedCommands.error(404, "not_found", "Operation not found.")]
    await composer.send(working: false)
    let ids = fixture.http.bodies("POST messages").map(ComposerFixture.operationId(in:))
    #expect(ids.count == 2 && Set(ids).count == 2)
  }

  @Test func dismissingOneMessageLeavesTheOthers() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    for words in ["First", "Second"] {
      composer.draft = words
      Self.fail(fixture, landing: .notAccepted)
      await composer.send(working: false)
      composer.draft = ""
    }
    composer.discard(try #require(composer.recoverable.first { $0.text == "First" }).id)
    #expect(composer.recoverable.map(\.text) == ["Second"])
    #expect(composer.notice == .notLanded)
  }

  @Test func aDismissedStopQuestionDoesNotComeBackAfterARelaunch() async throws {
    let fixture = ComposerFixture()
    try fixture.ledger.upsert(PendingOperation(id: "stop-1", kind: .runStop, target: "run-1", body: CommandClient.stopBody(operationId: "stop-1"), state: .unknown, botId: "bot-1"))
    let composer = fixture.make()
    await composer.recover()
    #expect(composer.notice == .stopUnknown)
    #expect(composer.canDismissNotice())
    composer.dismissNotice()
    composer.invalidate()
    let relaunched = fixture.make()
    defer { relaunched.invalidate() }
    await relaunched.recover()
    #expect(relaunched.notice == nil)
  }

  @Test(arguments: [false, true])
  func aRestoredDraftIsClearedOnlyIfThePersonHasNotEditedIt(edited: Bool) async throws {
    let fixture = ComposerFixture()
    var composer = fixture.make()
    composer.draft = "Continue."
    await composer.send(working: false)
    composer.flushDraft()
    let id = try #require(fixture.ledger.load().first?.id)
    if edited {
      composer.draft = "Continue with this."
      composer.draft = "Continue."
      composer.flushDraft()
    }
    composer.invalidate()
    composer = fixture.make()
    defer { composer.invalidate() }
    fixture.http.replies["GET operation"] = [ScriptedCommands.receipt(id, execution: "succeeded")]
    await composer.check(id)
    #expect(composer.draft == (edited ? "Continue." : ""))
    #expect(DraftStore(partition: "p", base: fixture.base).load(botId: "bot-1") == (edited ? "Continue." : ""))
    #expect(fixture.http.count("POST messages") == 1)
  }
}

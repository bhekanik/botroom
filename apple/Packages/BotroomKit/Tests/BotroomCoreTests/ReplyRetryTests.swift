import Foundation
import Testing
@testable import BotroomCore

@MainActor
private final class RetryWindow {
  var value: TranscriptWindow
  init(_ value: TranscriptWindow) { self.value = value }
}

@MainActor
@Suite struct ReplyRetryTests {

  @Test(arguments: [false, true])
  func aLostRetryAnswerIsReadWithoutRepostingAgainstAnotherTurn(hasRunId: Bool) async throws {
    let fixture = ComposerFixture()
    let failed = TranscriptMessage(id: "f", entryId: "f", speaker: .bot, text: "", failure: "Unavailable", runId: "failed-run")
    let window = RetryWindow(ComposerFixture.window([failed]))
    let earlier = ContinuousClock.now
    let composer = fixture.make(window: { window.value }, snapshotRun: { ("failed-run", earlier) })
    #expect(composer.replyRetry.canRetry(failed))
    await composer.replyRetry.retry(failed)
    #expect(composer.replyRetry.result == .unknown)
    #expect(fixture.http.count("POST retry") == 1)
    composer.draft = "another message"
    #expect(!composer.canSend(connected: true))
    await composer.replyRetry.retry(failed)
    #expect(fixture.http.count("POST retry") == 1)
    let runField = hasRunId ? #""runId":"retry-run","# : ""
    fixture.http.replies["GET /api/v1/chats/10779.0/transcript"] = [ScriptedCommands.ok(200,
      #"{"data":{"entries":[{"id":123,"kind":"botroom.input","data":{\#(runField)"retryOf":"failed-run"},"model":[{"role":"user","content":[{"type":"text","text":"Original words"}]}]}],"window":{"start":0,"total":1,"firstId":123,"lastId":123,"hasEarlier":false,"hasLater":false}},\#(ScriptedCommands.meta)}"#)]
    await composer.replyRetry.check()
    #expect(fixture.http.count("POST retry") == 1)
    #expect(fixture.http.count("GET /api/v1/chats/10779.0/transcript") == 1)
    #expect(composer.replyRetry.result == .accepted)
    #expect(composer.replyRetry.awaitingRun == !hasRunId)
    #expect(composer.canSend(connected: true) == hasRunId)
    #expect(fixture.ledger.load().first?.state == .settled)
    if hasRunId { #expect(composer.activeRunId() == "retry-run") }
    await composer.stop()
    let stops = fixture.ledger.load().filter { $0.kind == .runStop }
    #expect(stops.map(\.target) == (hasRunId ? ["retry-run"] : []))
    if !hasRunId {
      window.value = ComposerFixture.window([failed, TranscriptMessage(id: "r", entryId: "r", speaker: .person, text: "Original words", runId: "retry-run", retryOf: "failed-run")])
      composer.settle(with: window.value)
      #expect(!composer.replyRetry.awaitingRun)
      #expect(composer.activeRunId() == "retry-run")
      await composer.stop()
      #expect(fixture.ledger.load().first { $0.kind == .runStop }?.target == "retry-run")
    }
    composer.invalidate()
  }

  @Test func anUnconfirmedRetryCanBeGivenUpAndStaysGoneAfterReopening() async throws {
    let fixture = ComposerFixture()
    let failed = TranscriptMessage(id: "f", entryId: "f", speaker: .bot, text: "", failure: "Unavailable", runId: "failed-run")
    let composer = fixture.make(window: { ComposerFixture.window([failed]) })
    await composer.replyRetry.retry(failed)
    #expect(composer.replyRetry.result == .unknown)
    composer.draft = "another message"
    #expect(!composer.canSend(connected: true))
    composer.replyRetry.abandon()
    #expect(composer.replyRetry.result == nil)
    #expect(composer.replyRetry.pending == nil)
    #expect(composer.canSend(connected: true))
    #expect(composer.replyRetry.canRetry(failed))
    #expect(fixture.ledger.load().first { $0.kind == .chatRetry }?.state == .settled)
    composer.invalidate()
    let reopened = fixture.make(window: { ComposerFixture.window([failed]) })
    #expect(reopened.replyRetry.result == nil)
    #expect(reopened.replyRetry.pending == nil)
    reopened.invalidate()
  }

  @Test func aCutReplyIsRetriedByItsOwnRun() async throws {
    let fixture = ComposerFixture()
    let asked = TranscriptMessage(id: "a", entryId: "a", speaker: .person, text: "Original words", runId: "first-run")
    let window = RetryWindow(ComposerFixture.window([asked]))
    let composer = fixture.make(window: { window.value })
    let cut = CutReply(messageId: "a", runId: "cut-run", ranOutOfTime: false, canRetry: true)
    #expect(composer.replyRetry.canRetry(cut))
    #expect(!composer.replyRetry.canRetry(CutReply(messageId: "a", runId: "cut-run", ranOutOfTime: false, canRetry: false)))
    await composer.replyRetry.retry(cut)
    #expect(fixture.http.count("POST retry") >= 1)
    let entry = try #require(fixture.ledger.load().first { $0.kind == .chatRetry })
    #expect(entry.runId == "cut-run")
    #expect(!composer.replyRetry.canRetry(cut))
    composer.invalidate()
  }

  @Test func seeingTheRetriedInputResolvesRecoveryWithoutAnotherPost() async throws {
    let fixture = ComposerFixture()
    let failed = TranscriptMessage(id: "f", entryId: "f", speaker: .bot, text: "", failure: "Unavailable", runId: "failed-run")
    let window = RetryWindow(ComposerFixture.window([failed]))
    let original = fixture.make(window: { window.value })
    await original.replyRetry.retry(failed)
    original.invalidate()
    let recovered = fixture.make(window: { window.value })
    #expect(recovered.replyRetry.result == .unknown)
    window.value = ComposerFixture.window([failed, TranscriptMessage(id: "r", entryId: "r", speaker: .person, text: "Original words", runId: "new-run", retryOf: "failed-run")])
    recovered.settle(with: window.value)
    #expect(recovered.replyRetry.pending == nil)
    #expect(recovered.activeRunId() == "new-run")
    #expect(fixture.http.count("POST retry") == 1)
    recovered.invalidate()
  }

  private static let transcriptRoute = "GET /api/v1/chats/10779.0/transcript"
  private static let failedReply = TranscriptMessage(id: "f", entryId: "f", speaker: .bot, text: "", failure: "Unavailable", runId: "failed-run")
  private static let retriedWindow = ComposerFixture.window([
    failedReply,
    TranscriptMessage(id: "r", entryId: "r", speaker: .person, text: "Original words", runId: "retry-run", retryOf: "failed-run"),
    TranscriptMessage(id: "d", entryId: "d", speaker: .bot, text: "Finished reply", runId: "retry-run"),
  ])
  private static let pageWithoutTheRetry = ScriptedCommands.ok(200,
    #"{"data":{"entries":[{"id":122,"kind":"botroom.input","data":{},"model":[{"role":"user","content":[{"type":"text","text":"Older words"}]}]}],"window":{"start":0,"total":1,"firstId":122,"lastId":122,"hasEarlier":false,"hasLater":false}},\#(ScriptedCommands.meta)}"#)

  private func composer(_ fixture: ComposerFixture, holding route: String, _ held: HeldCommand, window: RetryWindow) throws -> ComposerStore {
    ComposerStore(botId: "bot-1", address: try BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: "p",
                  client: CommandClient(http: HeldRoute(route: route, held: held, rest: fixture.http)), storageBase: fixture.base,
                  chatId: { "10779.0" }, openChat: { nil }, window: { window.value })
  }

  @Test(arguments: [false, true])
  func aHeldWindowDoesNotWriteTheLedgerAfterTheSignInEnds(duringCheck: Bool) async throws {
    let fixture = ComposerFixture(), held = HeldCommand()
    let window = RetryWindow(ComposerFixture.window([Self.failedReply]))
    let composer = try composer(fixture, holding: duringCheck ? Self.transcriptRoute : "POST retry", held, window: window)
    defer { composer.invalidate() }
    if duringCheck { await composer.replyRetry.retry(Self.failedReply) }

    let call = Task {
      if duringCheck { await composer.replyRetry.check() } else { await composer.replyRetry.retry(Self.failedReply) }
    }
    await held.waitForRequest()
    window.value = Self.retriedWindow
    composer.settle(with: window.value)
    await held.release(ScriptedCommands.error(401, "auth_required"))
    await call.value

    #expect(composer.replyRetry.pending != nil)
    #expect(fixture.ledger.load().first?.state != .settled)
  }

  private static let pageWithTheRetry = ScriptedCommands.ok(200,
    #"{"data":{"entries":[{"id":123,"kind":"botroom.input","data":{"runId":"retry-run","retryOf":"failed-run"},"model":[{"role":"user","content":[{"type":"text","text":"Original words"}]}]}],"window":{"start":0,"total":1,"firstId":123,"lastId":123,"hasEarlier":false,"hasLater":false}},\#(ScriptedCommands.meta)}"#)

  private func sentBody(_ fixture: ComposerFixture, _ index: Int) throws -> [String: String] {
    let bodies = fixture.http.bodies("POST retry")
    try #require(bodies.indices.contains(index), "POST \(index + 1) was never sent.")
    return try #require(JSONSerialization.jsonObject(with: bodies[index]) as? [String: String])
  }

  @Test func aLostAnswerRepostsTheSameOperationAndTheReplayFreesTheComposer() async throws {
    let fixture = ComposerFixture()
    let window = RetryWindow(ComposerFixture.window([Self.failedReply]))
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    await composer.replyRetry.retry(Self.failedReply)
    #expect(composer.replyRetry.result == .unknown)

    fixture.http.replies[Self.transcriptRoute] = [Self.pageWithoutTheRetry, Self.pageWithTheRetry]
    fixture.http.replies["POST retry"] = [ScriptedCommands.ok(202, #"{"data":{"id":123,"replayed":true},\#(ScriptedCommands.meta)}"#)]
    await composer.replyRetry.check()

    #expect(fixture.http.count("POST retry") == 2)
    let first = try sentBody(fixture, 0), second = try sentBody(fixture, 1)
    #expect(first["operationId"] == second["operationId"])
    #expect(second["expectedRunId"] == "failed-run")
    #expect(composer.replyRetry.result == .accepted)
    #expect(composer.replyRetry.pending == nil)
    #expect(!composer.replyRetry.awaitingRun, "The attempt already exists, so nothing is left to wait for.")
    #expect(fixture.ledger.load().first?.state == .settled)
    #expect(composer.activeRunId() == "retry-run")
    #expect(!composer.replyRetry.canRetry(Self.failedReply))
    composer.draft = "The next message"
    #expect(composer.canSend(connected: true))
  }

  @Test func aCompetingRetryRefusesTheRepostAndFreesTheComposer() async throws {
    let fixture = ComposerFixture()
    let window = RetryWindow(ComposerFixture.window([Self.failedReply]))
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    await composer.replyRetry.retry(Self.failedReply)

    fixture.http.replies[Self.transcriptRoute] = [Self.pageWithoutTheRetry]
    fixture.http.replies["POST retry"] = [ScriptedCommands.error(400, "invalid_input", "Only the latest reply can be retried.")]
    await composer.replyRetry.check()

    #expect(composer.replyRetry.result == .refused("Only the latest reply can be retried."))
    #expect(composer.replyRetry.pending == nil)
    #expect(!composer.replyRetry.canCheck)
    #expect(fixture.ledger.load().first?.state == .settled)
    #expect(fixture.http.count("POST retry") == 2)
    composer.draft = "The next message"
    #expect(composer.canSend(connected: true))
  }

  @Test func bothTheCharacterLimitAndTheEncodedBodyLimitApply() {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = String(repeating: "😀", count: 16_001)
    #expect(composer.isOverLimit)
    composer.draft = String(repeating: "界", count: 24_000)
    #expect(!composer.isOverLimit)
    #expect(composer.isOverBodyLimit)
    #expect(!composer.canSend(connected: true))
    composer.invalidate()
  }
}

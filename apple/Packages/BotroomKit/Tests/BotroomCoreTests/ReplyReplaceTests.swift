import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ReplyReplaceTests {
  @MainActor private final class Window {
    var value: TranscriptWindow
    init(_ messages: [TranscriptMessage]) { value = ComposerFixture.window(messages) }
  }

  private static let asked = TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "Compare the stays", runId: "run-1")
  private static let reply = TranscriptMessage(id: "2/0", entryId: "2", speaker: .bot, text: "Stay A is best.", runId: "run-1")
  private static let transcript = "GET /api/v1/chats/10779.0/transcript"

  private static func page(_ data: String, words: String = "Compare the stays") -> Result<HTTPResult, TransportFailure> {
    ScriptedCommands.ok(200, #"{"data":{"entries":[{"id":3,"kind":"botroom.input","data":\#(data),"model":[{"role":"user","content":[{"type":"text","text":"\#(words)"}]}]}],"window":{"start":0,"total":1,"firstId":3,"lastId":3,"hasEarlier":false,"hasLater":false}},\#(ScriptedCommands.meta)}"#)
  }
  private static func accepted(replayed: Bool = false) -> Result<HTTPResult, TransportFailure> {
    ScriptedCommands.ok(202, #"{"data":{"id":12\#(replayed ? #","replayed":true"# : "")},\#(ScriptedCommands.meta)}"#)
  }
  private func posted(_ fixture: ComposerFixture, _ index: Int = 0) throws -> [String: Any] {
    let bodies = fixture.http.bodies("POST retry")
    try #require(bodies.indices.contains(index))
    return try #require(JSONSerialization.jsonObject(with: bodies[index]) as? [String: Any])
  }

  @Test func regenerateNamesTheReplyItReplacesAndWaitsForItsRun() async throws {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    fixture.http.replies["POST retry"] = [Self.accepted()]
    await composer.replyRetry.regenerate(Self.reply)
    let body = try posted(fixture)
    #expect(body["regenerate"] as? Bool == true && body["expectedRunId"] as? String == "run-1")
    #expect(body["content"] == nil && body["model"] == nil && body["scope"] == nil)
    #expect(composer.replyRetry.awaitingRun && !composer.replyRetry.canReplace(Self.reply))
    composer.draft = "Another message"
    #expect(!composer.canSend(connected: true))
    let again = TranscriptMessage(id: "3/0", entryId: "3", speaker: .person, text: "Compare the stays", runId: "run-2", retryOf: "run-1")
    window.value = ComposerFixture.window([Self.asked, Self.reply, again])
    composer.settle(with: window.value)
    #expect(!composer.replyRetry.awaitingRun && composer.activeRunId() == "run-2" && composer.canSend(connected: true))
  }

  @Test func anotherModelIsForThisReplyOnly() async throws {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    fixture.http.replies["POST retry"] = [Self.accepted()]
    await composer.replyRetry.regenerate(Self.reply, model: ModelRef(provider: "openrouter", model: "anthropic/claude-sonnet-5.5"))
    let body = try posted(fixture)
    #expect(body["model"] as? [String: String] == ["provider": "openrouter", "id": "anthropic/claude-sonnet-5.5"])
    #expect(body["scope"] as? String == "once" && body["regenerate"] as? Bool == true)
  }

  @Test func aLostRegenerateIsReadBackAndNotSentAgain() async {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    fixture.http.replies[Self.transcript] = [Self.page(#"{"runId":"run-2","retryOf":"run-1"}"#)]
    await composer.replyRetry.regenerate(Self.reply)
    #expect(composer.replyRetry.result == .accepted && composer.replyRetry.pending == nil)
    #expect(fixture.http.count("POST retry") == 1 && fixture.http.count(Self.transcript) == 1)
    #expect(fixture.ledger.load().first?.state == .settled && composer.activeRunId() == "run-2")
  }

  @Test func aLostEditIsReadBackByTheEditItReplaced() async {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    fixture.http.replies[Self.transcript] = [Self.page(#"{"runId":"run-2","retryOf":"run-1","edited":true}"#, words: "Compare three stays")]
    await composer.replyRetry.edit(Self.asked, text: "Compare three stays")
    #expect(composer.replyRetry.result == .accepted && composer.replyRetry.pending == nil)
    #expect(fixture.http.count("POST retry") == 1)
  }

  @Test func checkRepeatsTheSameEditUnderItsOwnOperation() async throws {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    fixture.http.replies[Self.transcript] = [Self.page("{}", words: "Older words")]
    await composer.replyRetry.edit(Self.asked, text: "Compare three stays")
    #expect(composer.replyRetry.isPending(Self.asked) && composer.replyRetry.canCheck && fixture.http.count("POST retry") == 1)
    await composer.replyRetry.regenerate(Self.reply)
    await composer.replyRetry.edit(Self.asked, text: "Something else")
    #expect(fixture.http.count("POST retry") == 1)
    fixture.http.replies[Self.transcript] = [Self.page("{}", words: "Older words")]
    fixture.http.replies["POST retry"] = [Self.accepted(replayed: true)]
    await composer.replyRetry.check()
    let first = try posted(fixture), second = try posted(fixture, 1)
    #expect(first["operationId"] as? String == second["operationId"] as? String)
    #expect(second["content"] as? String == "Compare three stays" && second["expectedRunId"] as? String == "run-1")
    #expect(composer.replyRetry.result == .accepted && composer.replyRetry.pending == nil)
  }

  @Test func anEditAfterARegenerateNamesTheNewestAttempt() async throws {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    fixture.http.replies["POST retry"] = [Self.accepted(), Self.accepted()]
    await composer.replyRetry.regenerate(Self.reply)
    let again = TranscriptMessage(id: "3/0", entryId: "3", speaker: .person, text: "Compare the stays", runId: "run-2", retryOf: "run-1")
    window.value = ComposerFixture.window([Self.asked, Self.reply, again, TranscriptMessage(id: "4/0", entryId: "4", speaker: .bot, text: "Stay B.", runId: "run-2")])
    composer.settle(with: window.value)
    #expect(composer.replyRetry.canReplace(Self.asked) && !composer.replyRetry.canReplace(Self.reply))
    await composer.replyRetry.edit(Self.asked, text: "Compare three stays")
    #expect(try posted(fixture, 1)["expectedRunId"] as? String == "run-2")
  }

  @Test func aLostEditSurvivesARelaunch() async throws {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    let first = fixture.make(window: { window.value })
    await first.replyRetry.edit(Self.asked, text: "Compare three stays")
    first.invalidate()
    let second = fixture.make(window: { window.value })
    defer { second.invalidate() }
    #expect(second.replyRetry.isPending(Self.asked))
    var edited = TranscriptMessage(id: "3/0", entryId: "3", speaker: .person, text: "Compare three stays", runId: "run-2")
    edited.editOf = "run-1"
    window.value = ComposerFixture.window([Self.asked, Self.reply, edited])
    second.settle(with: window.value)
    #expect(second.replyRetry.pending == nil && second.replyRetry.result == .accepted && fixture.http.count("POST retry") == 1)
  }

  @Test(arguments: [true, false])
  func aRefusalSaysWhichActionFailedAndLeavesTheComposerFree(editing: Bool) async {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    let composer = fixture.make(window: { window.value })
    defer { composer.invalidate() }
    fixture.http.replies["POST retry"] = [ScriptedCommands.error(400, "invalid_input", "Only the latest reply can be retried.")]
    if editing { await composer.replyRetry.edit(Self.asked, text: "Other words") } else { await composer.replyRetry.regenerate(Self.reply) }
    #expect(composer.replyRetry.result == .refused("\(editing ? "Couldn’t send your edit" : "Couldn’t regenerate"). Only the latest reply can be retried."))
    #expect(composer.replyRetry.pending == nil && composer.replyRetry.canReplace(Self.reply))
    #expect(fixture.http.count(Self.transcript) == 0)
  }

  @Test func anEndedSignInStopsTheActionAndItsReadBack() async throws {
    let fixture = ComposerFixture(), window = Window([Self.asked, Self.reply])
    var ended = 0
    let composer = ComposerStore(botId: "bot-1", address: try BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: "p",
                                 client: CommandClient(http: fixture.http), storageBase: fixture.base, chatId: { "10779.0" }, openChat: { nil },
                                 window: { window.value }, isCurrent: { ended == 0 }, onSignedOut: { ended += 1 })
    defer { composer.invalidate() }
    fixture.http.replies["POST retry"] = [ScriptedCommands.error(401, "auth_required")]
    await composer.replyRetry.regenerate(Self.reply)
    #expect(ended == 1 && fixture.http.count(Self.transcript) == 0)
    await composer.replyRetry.regenerate(Self.reply)
    await composer.replyRetry.edit(Self.asked, text: "Other words")
    #expect(fixture.http.count("POST retry") == 1)
  }
}

import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ModelsStoreTests {
  private let address = try! BotroomAddress.parse("room.example.com")
  private let fast = ModelRef(provider: "openai", model: "gpt-5.5-mini")
  private let strong = ModelRef(provider: "openai", model: "gpt-5.5")
  private let paid = ModelRef(provider: "openrouter", model: "anthropic/claude-sonnet-5.5")

  private func store(_ server: NerdServer, current: @escaping @MainActor () -> Bool = { true },
                     signedOut: @escaping @MainActor () -> Void = {}) -> ModelsStore {
    ModelsStore(address: address, cookie: "fixture", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  @Test func aNewBotChoiceSendsTheRevisionItReadAndOffersUndo() async throws {
    let server = NerdServer([ModelsFixture().reply, ModelsFixture.saved(#"{"revision":12}"#), ModelsFixture(newBot: fast, newBotRevision: 12).reply,
                             ModelsFixture.saved(#"{"revision":13}"#), ModelsFixture(newBotRevision: 13).reply])
    let models = store(server)
    await models.refresh()
    #expect(await models.set(.newBot(fast)))
    #expect(models.selection(.newBot) == fast && models.undo?.words == "New bots model changed" && models.error == nil)
    #expect(try await server.body(1) == #"{"expectedRevision":7,"value":{"model":"gpt-5.5-mini","provider":"openai"}}"#)
    #expect(await models.undoLast())
    #expect(models.selection(.newBot) == nil && models.undo == nil)
    let requests = await server.requests
    #expect(requests[1].url?.path == "/api/v1/model-settings/new_bot" && requests[3].url?.path == "/api/v1/model-settings/new_bot/undo")
    #expect(try await server.body(3) == #"{"expectedRevision":12,"id":12}"#)
  }

  @Test func clearingAChoiceSendsAnExplicitNull() async throws {
    let server = NerdServer([ModelsFixture(newBot: fast).reply, ModelsFixture.saved(#"{"revision":8}"#), ModelsFixture().reply,
                             ModelsFixture.saved(#"{"revision":9}"#), ModelsFixture().reply])
    let models = store(server)
    await models.refresh()
    await models.set(.newBot(nil))
    #expect(try await server.body(1) == #"{"expectedRevision":7,"value":null}"#)
    #expect(!(await models.set(.background(.dream, nil))))
    await models.set(.chat(id: "chat-1", botId: "b", nil))
    #expect(try await server.body(3) == #"{"botId":"b","chatId":"chat-1","expectedRevision":4,"setting":"chat_model","value":null}"#)
  }

  @Test func aLostReplyReadsTheChoiceBackWithoutReplaying() async {
    let server = NerdServer([ModelsFixture().reply, ScriptedTranscripts.missing, ModelsFixture(dream: strong).reply])
    let models = store(server)
    await models.refresh()
    #expect(await models.set(.background(.dream, strong)))
    #expect(models.selection(.background(.dream)) == strong && models.error == nil && models.canChange && models.undo == nil)
    #expect(await server.requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET"])
  }

  @Test func anUnreadableResultStopsFurtherChanges() async {
    let server = NerdServer([ModelsFixture().reply])
    let models = store(server)
    await models.refresh()
    #expect(!(await models.set(.sameModel(false))))
    #expect(models.triesSameModel && !models.canChange && models.error(for: .sameModel) != nil)
    await models.set(.newBot(fast))
    #expect(await server.requests.filter { $0.httpMethod == "POST" }.count == 1)
  }

  @Test func aRefusalKeepsItsReasonWhenTheScreenReadsAgain() async {
    let server = NerdServer([ModelsFixture().reply, ModelsFixture.refusal("Only the workspace owner can change which models are used."),
                             ModelsFixture().reply, ModelsFixture().reply])
    let models = store(server)
    await models.refresh()
    await models.set(.newBot(fast))
    let screen = Task { await models.watch() }
    while await server.requests.count < 4 { await Task.yield() }
    while models.busy { await Task.yield() }
    screen.cancel()
    #expect(models.error(for: .newBot) == "Only the workspace owner can change which models are used." && models.error(for: .fallback) == nil)
    #expect(models.selection(.newBot) == nil && models.canChange)
  }

  @Test func undoOfAChoiceSomeoneElseChangedSaysSo() async {
    let server = NerdServer([ModelsFixture().reply, ModelsFixture.saved(#"{"revision":12}"#), ModelsFixture(newBot: fast, newBotRevision: 12).reply,
                             ModelsFixture.refusal("A newer edit exists; undo cannot overwrite it."), ModelsFixture(newBot: strong, newBotRevision: 14).reply])
    let models = store(server)
    await models.refresh()
    await models.set(.newBot(fast))
    #expect(!(await models.undoLast()))
    #expect(models.error(for: .newBot) == "A newer change exists; undo skipped" && models.selection(.newBot) == strong)
  }

  @Test func chatModelResetScopesUndoToThatChatAndReportsUndoFailure() async {
    let cleared = ModelsFixture(chatOverride: nil, chatRevision: 5).reply
    let server = NerdServer([ModelsFixture().reply, ModelsFixture.saved(#"{"revision":5,"auditId":5}"#), cleared,
                             ModelsFixture.refusal("Couldn’t restore the previous model."), cleared])
    let models = store(server)
    await models.refresh()
    #expect(await models.set(.chat(id: "chat-1", botId: "b", nil)))
    #expect(models.undo?.target == .chat("chat-1"))
    #expect(models.undo?.target != .chat("chat-2"))
    #expect(!(await models.undoLast()))
    #expect(models.error(for: .chat("chat-1")) == "Couldn’t restore the previous model.")
  }

  @Test func theFallbackListAndSameModelUseTheirOwnRevisions() async throws {
    let saved = #"{"models":[],"revision":21,"limit":4,"maxAttempts":3,"maxTries":6,"sameModel":{"enabled":false,"revision":31},"auditId":21}"#
    let server = NerdServer([ModelsFixture().reply, ModelsFixture.saved(saved), ModelsFixture(fallback: [fast]).reply,
                             ModelsFixture.saved(saved), ModelsFixture(fallback: [fast], sameModel: false).reply,
                             ModelsFixture.saved(saved), ModelsFixture(fallback: [fast]).reply])
    let models = store(server)
    await models.refresh()
    await models.set(.fallback([fast], words: "GPT-5.5 mini added"))
    #expect(models.fallbackModels.map(\.id) == [fast] && models.undo?.words == "GPT-5.5 mini added")
    #expect(try await server.body(1) == #"{"expectedRevision":20,"models":[{"model":"gpt-5.5-mini","provider":"openai"}]}"#)
    await models.set(.sameModel(false))
    #expect(try await server.body(3) == #"{"expectedRevision":30,"sameModel":false}"#)
    #expect(await models.undoLast())
    #expect(try await server.body(5) == #"{"expectedRevision":31,"sameModel":true}"#)
  }

  @Test func aLateUnauthorizedReplyCannotEndAnotherSignIn() async {
    let server = NerdServer([ModelsFixture().reply, ModelsFixture.unauthorized], holdAt: 2)
    var current = true
    var ended = false
    let models = store(server, current: { current }, signedOut: { ended = true })
    await models.refresh()
    let save = Task { await models.set(.sameModel(false)) }
    await server.waitForHold()
    #expect(!models.triesSameModel)
    models.suspend()
    current = false
    await server.release()
    _ = await save.value
    #expect(!ended && models.triesSameModel && !models.canChange)
  }

  @Test func entriesFollowTheWebsGroupsReasonsAndSorts() throws {
    let value = try #require(ModelsSnapshot.decode(ModelsFixture().body))
    #expect(value.owner && value.models.count == 4)
    let own = value.entries()
    #expect(own.first { $0.id == paid }?.disabled == nil && own.first { $0.id == paid }?.price == .paid(input: "$3.00", output: "$15.00", cacheRead: "$0.30"))
    #expect(own.first { $0.id == paid }?.detail == "Intelligence 62 · 71 tok/s · Anthropic · 1M context · photos")
    #expect(value.entries(workspace: true).first { $0.id == paid }?.disabled == "Not for background jobs: they can’t use one person’s OpenRouter key")
    #expect(value.entries(includedReason: "Needs your own ChatGPT sign-in").first { $0.id == fast }?.disabled == "Needs your own ChatGPT sign-in")
    let gone = ModelRef(provider: "xai", model: "grok-9")
    #expect(ModelGroup.arrange(value.entries(current: [gone]), search: "", sort: .recommended).map(\.title)
      == ["Included in your plan", "Pay per use · OpenRouter", "No longer offered"])
    #expect(ModelGroup.arrange(own, search: "openai older", sort: .recommended).flatMap(\.entries).map(\.label) == ["GPT-4.1"])
    #expect(value.dataNote(for: paid) == "Your messages to this bot are sent to OpenRouter and Anthropic. Pay per use, from your OpenRouter key.")
    #expect([0, 0.000_02, 0.15, 2.5, 1200].map(ModelPrice.rate) == ["Free", "$0.00002", "$0.15", "$2.50", "$1,200"])
  }
}

private extension NerdServer {
  func body(_ index: Int) throws -> String {
    let data = try #require(requests[index].httpBody)
    let object = try JSONSerialization.jsonObject(with: data)
    return String(decoding: try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]), as: UTF8.self)
  }
}

@Suite struct OtherModelsTests {
  @Test func anotherModelSkipsTheCurrentOneAndPutsTheFailureListFirst() throws {
    let current = ModelRef(provider: "openai", model: "gpt-5.5"), paid = ModelRef(provider: "openrouter", model: "anthropic/claude-sonnet-5.5")
    let value = try #require(ModelsSnapshot.decode(ModelsFixture(fallback: [paid, current]).body))
    let entries = value.otherEntries(than: current)
    #expect(entries.map(\.id.model) == ["anthropic/claude-sonnet-5.5", "gpt-5.5-mini"])
    #expect(ModelGroup.arrange(entries, search: "", sort: .recommended).map(\.title) == ["If a model fails", "Included in your plan"])
  }
}

struct ModelsFixture {
  var newBot: ModelRef?
  var newBotRevision = 7
  var dream: ModelRef?
  var fallback: [ModelRef] = []
  var sameModel = true
  var chatOverride: ModelRef? = ModelRef(provider: "openai", model: "gpt-5.5")
  var chatRevision = 4

  var body: Data {
    func json(_ ref: ModelRef?) -> String { ref.map { #"{"provider":"\#($0.provider)","model":"\#($0.model)"}"# } ?? "null" }
    let list = fallback.map { #"{"provider":"\#($0.provider)","model":"\#($0.model)","name":"\#($0.model)","payPerUse":false,"available":true}"# }.joined(separator: ",")
    return Data(#"""
    {"data":{"bots":[],"groups":[],"viewer":{"owner":true},
     "chats":[{"id":"chat-1","botId":"b","title":"","conversationModel":{"override":\#(json(chatOverride)),"effective":{"provider":"openai","model":"gpt-5.5"},"revision":\#(chatRevision)}},{"id":"chat-2","botId":"c","title":"","conversationModel":null}],
     "models":[{"provider":"openai","id":"gpt-5.5","name":"GPT-5.5","payPerUse":false,"tier":"strongest","visible":true,"price":null},
      {"provider":"openai","id":"gpt-5.5-mini","name":"GPT-5.5 mini","payPerUse":false,"tier":"fast","visible":true},
      {"provider":"openai","id":"gpt-4.1","name":"GPT-4.1","payPerUse":false,"visible":false,"older":true},
      {"provider":7,"id":"broken"},
      {"provider":"openrouter","id":"anthropic/claude-sonnet-5.5","name":"Claude Sonnet 5.5","payPerUse":true,"lab":"Anthropic","input":["text","image"],"contextWindow":1000000,"intelligence":61.6,"tokensPerSecond":71.2,"price":{"input":3,"output":15,"cacheRead":0.3}}],
     "modelSettings":{"picker":{"show":[],"hide":[],"revision":0},"jobs":{"new_bot":{"source":"default","model":{"provider":"openai","id":"gpt-5.5","name":"GPT-5.5"},"unavailable":false,"chosen":\#(json(newBot)),"revision":\#(newBotRevision),"elsewhere":null},"dream":{"source":"automatic","model":null,"unavailable":false,"chosen":null,"revision":0,"elsewhere":null}}},
     "backgroundModels":{"subscription":true,
      "dream":{"chosen":\#(json(dream)),"inherited":false,"skip":null,"revision":9,"model":{"provider":"openai","id":"x","name":"GPT-5.5 mini"}},
      "understanding":{"chosen":null,"inherited":true,"skip":null,"revision":0,"model":null}},
     "modelFallback":{"models":[\#(list)],"revision":20,"limit":4,"maxAttempts":3,"maxTries":6,"sameModel":{"enabled":\#(sameModel),"revision":30}}},
     "meta":{"requestId":"fixture","contractVersion":"1"}}
    """#.utf8)
  }

  var reply: HTTPResult { HTTPResult(status: 200, headers: [:], body: body) }

  static func saved(_ data: String) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":\#(data),"meta":{"requestId":"fixture","contractVersion":"1"}}"#.utf8))
  }

  static func refusal(_ message: String) -> HTTPResult {
    HTTPResult(status: 409, headers: [:], body: Data(#"{"error":{"code":"conflict","message":"\#(message)","retryable":false,"requestId":"fixture"}}"#.utf8))
  }

  static let unauthorized = HTTPResult(status: 401, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Sign in again."}}"#.utf8))
}

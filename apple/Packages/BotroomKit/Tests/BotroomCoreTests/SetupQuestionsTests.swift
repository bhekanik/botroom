import Foundation
import Testing
@testable import BotroomCore

enum SetupFixtures {
  static var questions: [[String: Any]] { [
    ["key": "job", "question": "What should PA focus on first?", "options": ["Research a topic and compare evidence", "Help plan and organize work"]],
    ["key": "output", "question": "What would a useful result look like?", "options": ["A concise summary with sources"]],
  ] }

  static func setup(status: String = "active", step: Int = 0, revision: Int = 0, answers: [String: String] = [:], conflict: Bool = false,
                    editor: String? = "c1", bot: String = "pa") -> [String: Any] {
    ["botId": bot, "introChatId": "c1", "editorChatId": editor ?? NSNull(), "status": status, "step": step, "revision": revision, "baseRevision": 0,
     "base": "", "questions": questions, "question": step < questions.count ? questions[step] : NSNull(), "answers": answers,
     "introduction": "I'm PA. This setup changes no access or permissions.", "brief": answers.isEmpty ? "Be helpful." : "Job: \(answers["job"] ?? "")",
     "currentResponsibility": conflict ? "A newer brief." : "Be helpful.", "currentRevision": conflict ? 3 : 0, "conflict": conflict]
  }

  static func data(_ setup: [String: Any]?, mine: Bool = true, extra: [String: Any] = [:]) -> Data {
    var fields: [String: Any] = ["bots": [["id": "pa", "name": "PA", "access": ["mine": mine]]], "onboarding": setup ?? NSNull()]
    fields.merge(extra) { _, new in new }
    return CardFixtures.workspace(extra: fields)
  }

  static func reply(_ setup: [String: Any]?, mine: Bool = true, extra: [String: Any] = [:]) -> ScriptedServer.Reply {
    .result(HTTPResult(status: 200, headers: [:], body: data(setup, mine: mine, extra: extra)))
  }

  static func card(_ setup: [String: Any]) -> DecisionCard { DecisionCardSet.decode(data(setup))!.setup! }
}

@Suite struct SetupCardParsingTests {
  @Test func theSetupCardReadsTheServersFields() throws {
    let card = SetupFixtures.card(SetupFixtures.setup(step: 1, revision: 4, answers: ["job": "Plan"]))
    guard case .setup(let ask) = card.content else { Issue.record("Expected setup"); return }
    #expect(card.id == "setup" && card.source == .setup && card.rawId == "pa" && card.revision == 4 && card.isPending)
    #expect(ask.question?.text == "What would a useful result look like?" && ask.question?.key == "output" && ask.step == 1)
    #expect(ask.answers == ["job": "Plan"] && ask.brief == "Job: Plan" && ask.introChatId == "c1" && !ask.conflict)
    #expect(card.draftKey == "setup:pa:1")
  }

  @Test func aPausedOrSavedSetupIsNotPendingAndOnlyTheOwnerGetsOne() throws {
    let paused = SetupFixtures.card(SetupFixtures.setup(status: "paused"))
    guard case .setup(let ask) = paused.content else { Issue.record("Expected setup"); return }
    #expect(!paused.isPending && ask.isPaused && ask.isUnfinished)
    #expect(DecisionCardSet.decode(SetupFixtures.data(SetupFixtures.setup(), mine: false))?.setup == nil)
    #expect(DecisionCardSet.decode(SetupFixtures.data(nil))?.setup == nil)
    var broken = SetupFixtures.setup()
    broken["revision"] = nil
    #expect(DecisionCardSet.decode(SetupFixtures.data(broken))?.setup == nil)
    #expect(DecisionCardSet.decode(SetupFixtures.data(SetupFixtures.setup()))?.cards.isEmpty == true, "The setup card never joins the queue of asks.")
  }

  @Test func aPausedSetupLandsOnTheSetupCard() {
    #expect(NeedsPlace(target: "setup-pa") == .conversation(.card("setup")))
    #expect(ConversationAnchor(card: "setup") == .card("setup"))
  }
}

@Suite struct SetupAnswerTests {
  private let read = "GET /api/v1/workspace"
  private let path = "POST /api/v1/chats/c1/onboarding"

  private func send(_ server: ScriptedServer, _ card: DecisionCard, _ step: SetupStep) async -> AskResult {
    let answerer = ApprovalAnswerer(client: NotificationsClient(http: server), ledger: AnswerLedger(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
    return await answerer.answer(ask: card, .setup(step), chatId: "c1", profile: CardFixtures.profile, cookie: "tok")
  }

  @Test func eachStepSendsTheRevisionAndOnlyWhatTheServerTakes() async throws {
    let server = ScriptedServer()
    server.on(path, AskFixtures.receipt(SetupFixtures.setup(step: 1, revision: 1, answers: ["job": "Plan"])))
    let result = await send(server, SetupFixtures.card(SetupFixtures.setup()), .answer(" Plan "))
    #expect(result.outcome == .settled && result.card?.revision == 1)
    let body = server.json(try #require(server.requests(path).first))
    #expect(Set(body.keys) == ["botId", "expectedRevision", "action", "answer"])
    #expect(body["botId"] as? String == "pa" && body["expectedRevision"] as? Int == 0 && body["action"] as? String == "answer" && body["answer"] as? String == " Plan ")

    let combine = SetupFixtures.card(SetupFixtures.setup(step: 2, revision: 5, answers: ["job": "Plan"], conflict: true))
    let second = ScriptedServer()
    second.on(path, AskFixtures.receipt(SetupFixtures.setup(step: 2, revision: 6, answers: ["job": "Plan"])))
    #expect(await send(second, combine, .reconcile).outcome == .settled)
    let reconcile = second.json(try #require(second.requests(path).last))
    #expect(reconcile["action"] as? String == "reconcile" && reconcile["expectedResponsibilityRevision"] as? Int == 3 && reconcile["answer"] == nil)
    #expect(server.requests(read).isEmpty)
  }

  @Test(arguments: [0, 1, 2, 3, 4]) func aLostReplyIsReadBackOnceAndNeverSentAgain(_ kind: Int) async {
    let server = ScriptedServer()
    let (before, after, step): ([String: Any], [String: Any], SetupStep) = switch kind {
    case 0: (SetupFixtures.setup(), SetupFixtures.setup(step: 1, revision: 1, answers: ["job": "Plan"]), .answer("Plan"))
    case 1: (SetupFixtures.setup(), SetupFixtures.setup(step: 1, revision: 1), .skip)
    case 2: (SetupFixtures.setup(step: 1, revision: 3), SetupFixtures.setup(step: 0, revision: 4), .back)
    case 3: (SetupFixtures.setup(step: 2, revision: 3), SetupFixtures.setup(status: "saved", step: 2, revision: 4), .save)
    default: (SetupFixtures.setup(revision: 2), SetupFixtures.setup(status: "paused", revision: 3), .pause)
    }
    server.on(path, kind.isMultiple(of: 2) ? .failure(.unreachable) : ScriptedServer.error(503, "unavailable"))
    server.on(read, SetupFixtures.reply(after))
    #expect(await send(server, SetupFixtures.card(before), step).outcome == .settled)
    #expect(server.requests(path).count == 1)
  }

  @Test func aStaleRevisionShowsTheServersWords() async {
    let server = ScriptedServer()
    let words = "Setup revision changed. Refresh before editing; your draft is retained."
    server.on(path, AskFixtures.refusal(words))
    server.on(read, SetupFixtures.reply(SetupFixtures.setup(step: 1, revision: 1, answers: ["job": "Elsewhere"])))
    let result = await send(server, SetupFixtures.card(SetupFixtures.setup()), .answer("Plan"))
    #expect(result.outcome == .failed && result.message == words)
    #expect(server.requests(path).count == 1)
  }

  @Test func aLostReplyThatCannotBeReadIsUnknownAndOneThatMovedElsewhereIsChanged() async {
    let server = ScriptedServer()
    server.on(path, .failure(.unreachable))
    server.on(read, .failure(.unreachable))
    #expect(await send(server, SetupFixtures.card(SetupFixtures.setup()), .answer("Plan")).outcome == .unknown)
    let moved = ScriptedServer()
    moved.on(path, .failure(.unreachable))
    moved.on(read, SetupFixtures.reply(SetupFixtures.setup(step: 1, revision: 2, answers: ["job": "Elsewhere"])))
    #expect(await send(moved, SetupFixtures.card(SetupFixtures.setup()), .answer("Plan")).outcome == .changed)
  }
}

@MainActor @Suite struct SetupCardStoreTests {
  private let read = "GET /api/v1/workspace"
  private let path = "POST /api/v1/chats/c1/onboarding"

  private func store(_ server: ScriptedServer, held: Bool = false) -> DecisionCardStore {
    let notifications = NotificationsClient(http: server)
    return DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok", notifications: notifications,
                             answerer: ApprovalAnswerer(client: notifications, ledger: AnswerLedger(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))),
                             commands: CommandClient(http: server), isHeld: { held })
  }

  @Test func aNewConversationShowsTheCardAndAWrittenOneWaitsForResume() async throws {
    let server = ScriptedServer()
    server.on(read, SetupFixtures.reply(SetupFixtures.setup()))
    let store = store(server)
    await store.refresh()
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil, personWrote: false).map(\.id) == ["setup"])
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil).isEmpty, "Once the person has written, setup waits for Resume.")
    #expect(await store.resumeSetup())
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil).map(\.id) == ["setup"])
    #expect(server.requests(path).isEmpty, "An active setup resumes without a request.")
  }

  @Test func anotherAskHidesTheCardUntilResumeAndAnotherChatNeverShowsIt() async throws {
    let server = ScriptedServer()
    let question = AskFixtures.question()
    server.on(read, SetupFixtures.reply(SetupFixtures.setup(), extra: ["intentQuestions": [question]]))
    let store = store(server)
    await store.refresh()
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil, personWrote: false).map(\.id) == ["intent-q1"])
    let elsewhere = ScriptedServer()
    elsewhere.on(read, SetupFixtures.reply(SetupFixtures.setup(editor: "c2")))
    let other = self.store(elsewhere)
    await other.refresh()
    #expect(other.slots(bot: "PA", zone: .gmt, notBefore: nil, personWrote: false).isEmpty)
  }

  @Test func resumingAPausedSetupSendsResumeOnceWithItsRevision() async throws {
    let server = ScriptedServer()
    server.on(read, SetupFixtures.reply(SetupFixtures.setup(status: "paused", step: 1, revision: 6)), SetupFixtures.reply(SetupFixtures.setup(step: 1, revision: 7)))
    server.on(path, AskFixtures.receipt(SetupFixtures.setup(step: 1, revision: 7)))
    let store = store(server)
    await store.refresh()
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil, personWrote: false).isEmpty)
    #expect(await store.resumeSetup())
    let body = server.json(try #require(server.requests(path).first))
    #expect(body["action"] as? String == "resume" && body["expectedRevision"] as? Int == 6)
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil).map(\.id) == ["setup"])
    #expect(await store.resumeSetup())
    #expect(server.requests(path).count == 1)
  }

  @Test func aLostResumeThatCannotBeReadIsNotSentAgainUntilARead() async throws {
    let server = ScriptedServer()
    server.on(read, SetupFixtures.reply(SetupFixtures.setup(status: "paused", revision: 2)), .failure(.unreachable), .failure(.unreachable),
              SetupFixtures.reply(SetupFixtures.setup(revision: 3)))
    server.on(path, .failure(.unreachable))
    let store = store(server)
    await store.refresh()
    #expect(!(await store.resumeSetup()))
    #expect(store.activity(for: "setup").notice == .unknown)
    #expect(await store.resumeSetup(), "The next press reads first, and the read shows it resumed.")
    #expect(server.requests(path).count == 1)
  }

  @Test func theTypedAnswerStaysAfterARefusalAndGoesAfterTheStepSettles() async throws {
    let server = ScriptedServer()
    server.on(read, SetupFixtures.reply(SetupFixtures.setup()), SetupFixtures.reply(SetupFixtures.setup()), SetupFixtures.reply(SetupFixtures.setup()),
              SetupFixtures.reply(SetupFixtures.setup(step: 1, revision: 1, answers: ["job": "Plan"])))
    server.on(path, AskFixtures.refusal("Setup answer must be between 1 and 1000 characters."), AskFixtures.receipt(SetupFixtures.setup(step: 1, revision: 1, answers: ["job": "Plan"])))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.setup)
    store.keep("Plan", for: card)
    await store.answer(card, .setup(.answer("Plan")))
    #expect(store.activity(for: "setup").notice == .refused("Setup answer must be between 1 and 1000 characters."))
    #expect(store.entry(for: try #require(store.setup)) == "Plan")
    await store.answer(try #require(store.setup), .setup(.answer("Plan")))
    let next = try #require(store.setup)
    guard case .setup(let ask) = next.content else { Issue.record("Expected setup"); return }
    #expect(ask.step == 1 && store.entry(for: next).isEmpty && store.activity(for: "setup").notice == nil)
  }

  @Test func savingEndsTheCard() async throws {
    let server = ScriptedServer()
    let review = SetupFixtures.setup(step: 2, revision: 4, answers: ["job": "Plan"])
    server.on(read, SetupFixtures.reply(review), SetupFixtures.reply(SetupFixtures.setup(status: "saved", step: 2, revision: 5, answers: ["job": "Plan"])))
    server.on(path, AskFixtures.receipt(SetupFixtures.setup(status: "saved", step: 2, revision: 5, answers: ["job": "Plan"])))
    let store = store(server)
    await store.refresh()
    #expect(await store.resumeSetup())
    await store.answer(try #require(store.setup), .setup(.save))
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil).isEmpty && store.setup?.isPending == false)
  }
}

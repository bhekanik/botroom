import Foundation
import Testing
@testable import BotroomCore

private enum RuleFixtures {
  static let created = 1_794_628_800_000.0

  static func rule(status: String = "pending", message: [String: Any]? = ["chatId": "c1", "entryId": "j7"], decided: Double? = nil, quote: String? = nil) -> [String: Any] {
    ["id": "r1", "text": "Don’t read mine.", "kind": "do_not", "quote": quote ?? NSNull() as Any, "status": status, "created": created,
     "decided": decided ?? NSNull() as Any, "message": message ?? NSNull() as Any]
  }

  static func set(_ rows: [[String: Any]], extra: [String: Any] = [:]) -> DecisionCardSet {
    DecisionCardSet.decode(CardFixtures.workspace(extra: ["constraintProposals": rows].merging(extra) { _, new in new }))!
  }

  static func card(_ row: [String: Any] = rule()) -> DecisionCard { set([row]).cards[0] }
}

@Suite struct RuleCardTests {
  private let read = "GET /api/v1/workspace"
  private let decide = "POST /api/v1/constraint-proposals/r1/decision"

  private func send(_ server: ScriptedServer, _ answer: CardAnswer, card: DecisionCard = RuleFixtures.card()) async -> AskResult {
    let answerer = ApprovalAnswerer(client: NotificationsClient(http: server), ledger: AnswerLedger(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
    return await answerer.answer(ask: card, answer, chatId: "c1", profile: CardFixtures.profile, cookie: "tok")
  }

  @Test func everyKindOfNeedsYouItemHasAPlaceToActOn() throws {
    let fields = ["approval": "approvals", "policy": "policyCards", "intent": "intentQuestions", "setting": "settingCards",
                  "credential": "credentialRequests", "skill": "skillProposals", "constraint": "constraintProposals", "schedule": "scheduleProposals"]
    for kind in NeedsPlace.kinds {
      let target = "\(kind)-k1"
      let place = try #require(NeedsPlace(target: target), "\(kind) has no place to open")
      guard case .conversation(.card(let id)) = place, id != "setup" else { continue }
      let field = try #require(fields[kind], "\(kind) opens a card, so the apps must read one")
      let row: [String: Any] = ["id": "k1", "status": "pending", "fingerprint": "f", "created": 1]
      let set = DecisionCardSet.decode(CardFixtures.workspace(extra: [field: [row]]))
      #expect(set?.cards.contains { $0.id == id && $0.isPending } == true, "\(kind) has no card for \(id)")
    }
    #expect(NeedsPlace(target: "reconnect-r1") == .appConnections)
    #expect(NeedsPlace(target: "chatgpt-s1") == .models)
    #expect(NeedsPlace(target: "setup-pa") == .conversation(.card("setup")))
    #expect(NeedsPlace(target: "constraint-r1") == .conversation(.card("constraint-r1")))
  }

  @Test func aProposedRuleShowsItsWordsKindAndSource() throws {
    let card = RuleFixtures.card()
    guard case .rule(let ask) = card.content else { Issue.record("Expected a rule"); return }
    #expect(card.id == "constraint-r1" && card.source == .rule && card.isPending && card.chatId == nil)
    #expect(ask.text == "Don’t read mine." && ask.kindWords == "Something not to do" && ask.source == RuleAsk.Source(chatId: "c1", entryId: "j7"))
    guard case .rule(let gone) = RuleFixtures.card(RuleFixtures.rule(message: nil, quote: "Please don't read my personal Gmail.")).content else { Issue.record("Expected a rule"); return }
    #expect(gone.source == nil && gone.quote == "Please don't read my personal Gmail.")
  }

  @Test func aDecidedRuleLeavesOneLineSayingWhatHappened() throws {
    let utc = TimeZone(identifier: "UTC")!, british = Locale(identifier: "en_GB")
    let kept = RuleFixtures.card(RuleFixtures.rule(status: "active", decided: RuleFixtures.created + 86_400_000))
    #expect(kept.status == .approved)
    let line = try #require(kept.record(bot: "ButlerBot", zone: utc, locale: british))
    #expect(line.text.hasPrefix("You kept a rule: Don’t read mine.") && line.symbol == .granted)
    let dropped = RuleFixtures.card(RuleFixtures.rule(status: "rejected", decided: RuleFixtures.created))
    #expect(dropped.record(bot: "ButlerBot", zone: utc, locale: british)?.text.hasPrefix("You dropped a rule: Don’t read mine.") == true)
  }

  @Test func keepAndDropPostOnceForThisChatAndTheReceiptSettlesThem() async throws {
    let server = ScriptedServer()
    server.on(decide, AskFixtures.receipt(["id": "r1", "status": "active", "kept": true]))
    #expect(await send(server, .keepRule(true)).outcome == .settled)
    let body = server.json(try #require(server.requests(decide).first))
    #expect(body["chatId"] as? String == "c1" && body["keep"] as? Bool == true && Set(body.keys) == ["chatId", "keep"])
    let dropping = ScriptedServer()
    dropping.on(decide, AskFixtures.receipt(["id": "r1", "status": "rejected", "kept": false]))
    #expect(await send(dropping, .keepRule(false)).outcome == .settled)
    #expect(server.sent.count == 1 && dropping.sent.count == 1)
  }

  @Test func aLostReplyIsReadBackAndARuleDecidedElsewhereIsNotDecidedAgain() async throws {
    let server = ScriptedServer()
    server.on(decide, .failure(.unreachable))
    server.on(read, .result(HTTPResult(status: 200, headers: [:], body: CardFixtures.workspace(extra: ["constraintProposals": [RuleFixtures.rule(status: "active")]]))))
    #expect(await send(server, .keepRule(true)).outcome == .settled)
    #expect(server.requests(decide).count == 1)
    let other = ScriptedServer()
    other.on(decide, ScriptedServer.error(400, "That proposal is not waiting for a decision."))
    other.on(read, .result(HTTPResult(status: 200, headers: [:], body: CardFixtures.workspace(extra: ["constraintProposals": [RuleFixtures.rule(status: "rejected")]]))))
    #expect(await send(other, .keepRule(true)).outcome == .changed)
  }

  @Test func theSameReadSaysWhichItemsAreStillOpen() {
    let set = RuleFixtures.set([], extra: ["attention": ["items": [["chatId": "c1", "kind": "input", "target": "constraint-r9"]]]])
    #expect(set.waiting == ["constraint-r9"] && set.cards.isEmpty)
  }
}

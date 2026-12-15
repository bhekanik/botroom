import Foundation
import Testing
@testable import BotroomCore

enum ReviewKind: String, CaseIterable, Sendable {
  case skill, knowledge, rule, preference, sheet

  func row(_ status: String = "pending", fingerprint: String = "fr") -> [String: Any] {
    switch self {
    case .skill: ReviewFixtures.skill(status: status)
    case .knowledge: ReviewFixtures.policy(ReviewFixtures.knowledge, status: status, fingerprint: fingerprint)
    case .rule: ReviewFixtures.policy(ReviewFixtures.rule, status: status, fingerprint: fingerprint)
    case .preference: ReviewFixtures.policy(ReviewFixtures.preference, status: status, fingerprint: fingerprint)
    case .sheet: ReviewFixtures.policy(ReviewFixtures.sheet(), status: status, fingerprint: fingerprint)
    }
  }

  var card: DecisionCard { ReviewFixtures.card(row()) }
  var yes: CardAnswer { self == .skill ? .saveSkill(nil) : .policy(true) }
  var no: CardAnswer { self == .skill ? .dismissSkill : .policy(false) }
  var yesPath: String { self == .skill ? "POST /api/v1/skill-drafts/sk1/approve" : "POST /api/v1/policy-cards/r1/decision" }
  var noPath: String { self == .skill ? "POST /api/v1/skill-drafts/sk1/reject" : yesPath }
  var accepted: String { self == .sheet ? "approved" : self == .skill ? "approved" : "applied" }
  var refused: String { self == .skill ? "rejected" : "denied" }
}

@Suite struct ReviewCardParsingTests {
  private let british = Locale(identifier: "en_GB")
  private let utc = TimeZone(identifier: "UTC")!

  @Test func aNewSkillCarriesItsDraftAudienceAndBots() throws {
    let card = ReviewFixtures.card(ReviewFixtures.skill())
    guard case .skill(let ask) = card.content else { Issue.record("Expected a skill"); return }
    #expect(card.id == "skill-sk1" && card.source == .skill && card.deadline != nil && card.draftKey == "skill:sk1")
    #expect(ask.draft.name == "Council tax" && ask.draft.files.map(\.path) == ["bands.md"] && !ask.updates && ask.bots.map(\.name) == ["PA", "DevBot"])
    #expect(ask.audience(ask.draft.scope) == "PA")
    #expect(ask.audience(SkillScope(all: true)) == "every bot of yours")
    #expect(ask.audience(SkillScope(all: true, bots: ["dev": false])) == "PA")
    #expect(ask.audience(SkillScope(all: false)) == "no bot yet")
  }

  @Test func aChangedSkillShowsEveryPartThatDiffers() throws {
    let before = ReviewFixtures.version("Council", body: "Read the bill.\nPay it.\n", files: [["path": "bands.md", "text": "A"], ["path": "old.md", "text": "x"]])
    guard case .skill(let ask) = ReviewFixtures.card(ReviewFixtures.skill(updates: before)).content else { Issue.record("Expected a skill"); return }
    var after = ask.draft
    after.files.append(SkillFile(path: "new.md", text: "y"))
    let diff = SkillDiff(before: try #require(ask.before), after: after)
    #expect(ask.updates && diff.sections.map(\.label) == ["Name, before and after", "Instructions, before and after"])
    #expect(diff.sections[1].lines == [SkillDiff.Line(change: .unchanged, text: "Read the bill."), SkillDiff.Line(change: .removed, text: "Pay it."),
                                       SkillDiff.Line(change: .added, text: "Check the band.")])
    #expect(diff.files.map { "\($0.what) \($0.path)" } == ["Added new.md", "Changed bands.md", "Removed old.md"])
    let same = SkillEdit(name: "Council", description: after.description, body: "Read the bill.\nPay it.\n",
                         files: [SkillFile(path: "bands.md", text: "A"), SkillFile(path: "old.md", text: "x")], scope: after.scope)
    #expect(SkillDiff(before: try #require(ask.before), after: same).isEmpty)
  }

  @Test func theDiffKeepsEveryLineOfBothVersionsInOrder() {
    for (before, after) in [("", "a\nb"), ("a\nb", ""), ("a\nb\nc\nd", "x\nb\ny\nd\ne"), ("a\na\na", "a\na"), ("one\n\ntwo\n", "one\ntwo\n\n"), ("same\n", "same\n")] {
      let lines = SkillDiff.lines(before: before, after: after)
      func text(_ kept: SkillDiff.Change) -> [String] { lines.filter { $0.change == .unchanged || $0.change == kept }.map(\.text) }
      func split(_ text: String) -> [String] {
        var parts = text.components(separatedBy: "\n")
        if parts.last == "" { parts.removeLast() }
        return parts
      }
      #expect(text(.removed) == split(before) && text(.added) == split(after))
    }
  }

  @Test func theLargestSkillDiffsFastEnoughToType() {
    for (count, every) in [(1000, 1), (1000, 3), (40_000, 1)] {
      let before = (0..<count).map { "\($0)" }
      let after = before.map { Int($0)!.isMultiple(of: every) ? "new \($0)" : $0 }
      let clock = ContinuousClock()
      var lines: [SkillDiff.Line] = []
      let taken = clock.measure { lines = SkillDiff.lines(before: before.joined(separator: "\n"), after: after.joined(separator: "\n")) }
      #expect(taken < .seconds(1), "\(count) lines took \(taken)")
      #expect(lines.filter { $0.change != .added }.map(\.text) == before && lines.filter { $0.change != .removed }.map(\.text) == after)
    }
  }

  @Test func theLimitsAndOnlyTheChangedFieldsGoToTheServer() throws {
    guard case .skill(let ask) = ReviewFixtures.card(ReviewFixtures.skill()).content else { Issue.record("Expected a skill"); return }
    #expect(ask.draft.problem == nil && ask.draft.changes(from: ask.draft) == nil)
    var edit = ask.draft
    edit.name = " "
    #expect(edit.problem == "A skill needs a name, a description and instructions.")
    edit.name = "Bills"
    edit.description = String(repeating: "a", count: 1025)
    #expect(edit.problem == "Description is 1,025 characters; the limit is 1,024. Shorten it.")
    edit.description = ask.draft.description
    edit.body = String(repeating: "é", count: 40_961)
    #expect(edit.problem == "Instructions are 81,922 bytes; the limit is 81,920." && edit.bodySize == "81,922 / 81,920 bytes")
    edit.body = ask.draft.body
    edit.files = []
    #expect(edit.changes(from: ask.draft) == SkillChanges(name: "Bills", description: nil, body: nil, files: [], scope: nil))
    #expect(SkillEdit(entry: edit.entry) == edit && SkillEdit(entry: "") == nil)
  }

  @Test func eachPolicyKindUsesTheWebsWords() throws {
    func review(_ kind: ReviewKind) throws -> ReviewAsk {
      guard case .review(let ask) = kind.card.content else { throw CancellationError() }
      return ask
    }
    let note = try review(.knowledge), rule = try review(.rule), preference = try review(.preference)
    #expect(note.title == "Share this note with the workspace?" && note.allow == "Share this exact note" && note.deny == "Don’t run")
    #expect(rule.title == "Save this permission rule?" && rule.allow == "Save this rule" && rule.exact.contains("\"pathPrefix\" : \"tax\""))
    #expect(preference.allow == "Change it" && preference.deny == "Don’t change" && preference.help == "An exact preference change. Not applied yet.")
    guard case .sheet(let sheet) = ReviewKind.sheet.card.content else { Issue.record("Expected a sheet"); return }
    #expect(sheet.changes.map(\.cell) == ["header · A", "row 1 · A"] && sheet.moreWords == "And 2 more cells." && sheet.route.hasPrefix("Google"))
    #expect(sheet.link?.absoluteString == "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz")
  }

  @Test func whatGrantsOrCannotBeDescribedHandsOff() {
    let badSkillFile = ReviewFixtures.version(files: [["path": 1]])
    var noScope = ReviewFixtures.skill()
    noScope["scope"] = NSNull()
    let rows: [[String: Any]] = [
      ReviewFixtures.policy(ReviewFixtures.task), ReviewFixtures.policy(ReviewFixtures.goal),
      ReviewFixtures.policy(["kind": "access"]), ReviewFixtures.policy(["kind": "secret_fill", "credential": "x", "host": "y"]),
      ReviewFixtures.policy(["kind": "knowledge"]), ReviewFixtures.policy(["kind": "rule", "rule": "allow all"]), ReviewFixtures.policy(["kind": "preference", "change": [String: String]()]),
      ReviewFixtures.policy(ReviewFixtures.sheet(preview: ["summary": "", "done": "", "route": "", "changes": [], "more": 0])),
      ReviewFixtures.policy(ReviewFixtures.sheet(extra: ["capabilityOffer": ["sink": "net.send"]])),
      ReviewFixtures.policy(ReviewFixtures.sheet(extra: ["rememberRule": ["decision": "allow"]])),
      ReviewFixtures.policy(ReviewFixtures.rule.merging(["grantOnly": true]) { _, new in new }),
      noScope, ReviewFixtures.skill(updates: badSkillFile),
    ]
    for row in rows {
      let card = ReviewFixtures.card(row)
      guard case .handOff = card.content else { Issue.record("Expected a hand-off for \(row)"); continue }
    }
  }

  @Test func settledCardsLeaveTheWebsLines() throws {
    func record(_ row: [String: Any], jobs: [[String: Any]] = []) -> CardRecordLine? { ReviewFixtures.card(row, jobs: jobs).record(bot: "PA", zone: utc, locale: british) }
    let saved = try #require(record(ReviewFixtures.skill(status: "approved")))
    #expect(saved.text == "Skill saved: Council tax · 22:13" && saved.detail == "It is yours, and it’s in Settings → Tools → Skills.")
    #expect(saved.settings == "skills" && saved.manage == "Open Skills")
    #expect(record(ReviewFixtures.skill(status: "approved", updates: ReviewFixtures.version()))?.text == "Skill updated: Council tax · 22:13")
    #expect(record(ReviewFixtures.skill(status: "rejected"))?.text == "Skill draft dismissed: Council tax · 22:13")
    #expect(record(ReviewFixtures.skill(status: "expired"))?.detail == "Nothing was saved. Ask the bot to draft it again.")
    #expect(record(ReviewKind.knowledge.row("denied"))?.text == "You denied: share this note with the workspace · 22:13")
    #expect(record(ReviewKind.rule.row("expired"))?.text == "Timed out, not run · 22:13")
    let savedRule = try #require(record(ReviewKind.rule.row("applied")))
    #expect(savedRule.text == "You allowed: save this permission rule · 22:13" && savedRule.settings == CardRecordLine.safety)
    #expect(record(ReviewKind.preference.row("applied")) == nil, "A one-time allow leaves nothing.")
    #expect(record(ReviewKind.sheet.row("denied"))?.detail == "Nothing was written.")
    #expect(record(ReviewKind.sheet.row("invalidated"))?.text.hasPrefix("Not written: Create the spreadsheet") == true)
    #expect(record(ReviewKind.sheet.row("applied")) == nil)
    #expect(record(ReviewKind.sheet.row("applied"), jobs: [["id": "j9", "status": "completed"]]) == nil)
    let check = try #require(record(ReviewKind.sheet.row("applied"), jobs: [["id": "j9", "status": "needs_review"]]))
    #expect(check.text.hasPrefix("Check the sheet: ") && check.sheet != nil && check.next?.hasPrefix("Open the sheet and check") == true)
    let failed = try #require(record(ReviewKind.sheet.row("applied"), jobs: [["id": "j9", "status": "failed", "workerId": "w1", "result": ["exitCode": 2]]]))
    #expect(failed.text.hasPrefix("Not changed: ") && failed.detail == "Google reported a problem, so nothing was written. Your bot has the details." && failed.sheet == nil)
    #expect(record(ReviewKind.sheet.row("applied"), jobs: [["id": "j9", "status": "cancelled", "reason": "Stopped."]])?.detail == "Stopped.")
  }
}

@Suite struct ReviewAnswerTests {
  private let read = "GET /api/v1/workspace"

  private func send(_ server: ScriptedServer, _ card: DecisionCard, _ answer: CardAnswer) async -> AskResult {
    let answerer = ApprovalAnswerer(client: NotificationsClient(http: server), ledger: AnswerLedger(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
    return await answerer.answer(ask: card, answer, chatId: "c1", profile: CardFixtures.profile, cookie: "tok")
  }

  @Test(arguments: ReviewKind.allCases) func eachAnswerPostsOnceAndItsReceiptSettlesIt(_ kind: ReviewKind) async throws {
    let server = ScriptedServer()
    server.on(kind.yesPath, AskFixtures.receipt(kind.row(kind.accepted)))
    #expect(await send(server, kind.card, kind.yes).outcome == .settled)
    let allowed = server.json(try #require(server.requests(kind.yesPath).first))
    if kind == .skill {
      #expect(allowed["chatId"] as? String == "c1" && allowed["edit"] == nil)
    } else {
      #expect(allowed["fingerprint"] as? String == "fr" && allowed["decision"] as? String == "allow" && Set(allowed.keys) == ["fingerprint", "decision"])
    }
    let refusing = ScriptedServer()
    refusing.on(kind.noPath, AskFixtures.receipt(kind.row(kind.refused)))
    #expect(await send(refusing, kind.card, kind.no).outcome == .settled)
    #expect(server.sent.count == 1 && refusing.sent.count == 1)
  }

  @Test func anEditedSkillSendsOnlyWhatChanged() async throws {
    let server = ScriptedServer()
    server.on(ReviewKind.skill.yesPath, AskFixtures.receipt(ReviewFixtures.skill(status: "approved")))
    let changes = SkillChanges(name: "Bills", description: nil, body: nil, files: nil, scope: SkillScope(all: true))
    #expect(await send(server, ReviewKind.skill.card, .saveSkill(changes)).outcome == .settled)
    let request = try #require(server.requests(ReviewKind.skill.yesPath).first)
    let edit = try #require(server.json(request)["edit"] as? [String: Any])
    #expect(Set(edit.keys) == ["name", "scope"] && (edit["scope"] as? [String: Any])?["all"] as? Bool == true)
  }

  @Test(arguments: ReviewKind.allCases) func aLostReplyIsReadBackAndNeverSentAgain(_ kind: ReviewKind) async {
    for lost in [ScriptedServer.Reply.failure(.unreachable), ScriptedServer.error(503, "unavailable"), ScriptedServer.ok("{}")] {
      let server = ScriptedServer()
      server.on(kind.yesPath, lost)
      server.on(read, ReviewFixtures.reply([kind.row(kind.accepted)]))
      #expect(await send(server, kind.card, kind.yes).outcome == .settled)
      #expect(server.requests(kind.yesPath).count == 1)
    }
    let server = ScriptedServer()
    server.on(kind.noPath, ScriptedServer.error(503, "unavailable"))
    server.on(read, .failure(.unreachable))
    #expect(await send(server, kind.card, kind.no).outcome == .unknown)
    #expect(server.requests(kind.noPath).count == 1)
  }

  @Test(arguments: ReviewKind.allCases) func aReceiptForAnotherDecisionIsNotBelieved(_ kind: ReviewKind) async {
    let server = ScriptedServer()
    server.on(kind.yesPath, AskFixtures.receipt(kind.row(kind.refused)))
    server.on(read, ReviewFixtures.reply([kind.row(kind.refused)]))
    #expect(await send(server, kind.card, kind.yes).outcome == .changed)
  }

  @Test(arguments: ReviewKind.allCases) func aCardAnsweredElsewhereOrMovedOnIsChanged(_ kind: ReviewKind) async {
    let answered = ScriptedServer()
    answered.on(kind.yesPath, AskFixtures.refusal("Review is stale, settled, expired or cancelled."))
    answered.on(read, ReviewFixtures.reply([kind.row(kind.refused)]))
    #expect(await send(answered, kind.card, kind.yes).outcome == .changed)

    let moved = ScriptedServer()
    moved.on(kind.yesPath, AskFixtures.refusal("Review is stale, settled, expired or cancelled."))
    moved.on(read, ReviewFixtures.reply([kind == .skill ? ReviewFixtures.skill(body: "Something else.") : kind.row(fingerprint: "other")]))
    #expect(await send(moved, kind.card, kind.yes).outcome == .changed)

    let gone = ScriptedServer()
    gone.on(kind.yesPath, AskFixtures.refusal("Not found.", status: 404))
    gone.on(read, ReviewFixtures.reply([]))
    #expect(await send(gone, kind.card, kind.yes).outcome == .changed)
  }

  @Test(arguments: ReviewKind.allCases) func anExpiredCardIsExpired(_ kind: ReviewKind) async {
    let server = ScriptedServer()
    server.on(kind.yesPath, AskFixtures.refusal("Review is stale, settled, expired or cancelled."))
    server.on(read, ReviewFixtures.reply([kind.row("expired")]))
    #expect(await send(server, kind.card, kind.yes).outcome == .expired)
    #expect(server.requests(kind.yesPath).count == 1)
  }

  @Test(arguments: ReviewKind.allCases) func aRefusalOnAStillWaitingCardShowsTheServersWords(_ kind: ReviewKind) async {
    let server = ScriptedServer()
    server.on(kind.yesPath, AskFixtures.refusal("This skill changed after the draft was made. Ask the bot to draft it again."))
    server.on(read, ReviewFixtures.reply([kind.row()]))
    let result = await send(server, kind.card, kind.yes)
    #expect(result.outcome == .failed && result.message == "This skill changed after the draft was made. Ask the bot to draft it again.")
  }

  @Test(arguments: ReviewKind.allCases) func offlineAndSignedOutAreNotReadBack(_ kind: ReviewKind) async {
    let server = ScriptedServer()
    server.on(kind.yesPath, .failure(.offline), ScriptedServer.error(401, "auth_required"))
    #expect(await send(server, kind.card, kind.yes).outcome == .failed)
    #expect(await send(server, kind.card, kind.yes).outcome == .signedOut)
    #expect(server.requests(read).isEmpty)
  }
}

@MainActor @Suite struct ReviewCardStoreTests {
  private let read = "GET /api/v1/workspace"

  private func store(_ server: ScriptedServer) -> DecisionCardStore {
    let notifications = NotificationsClient(http: server)
    return DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok", notifications: notifications,
                             answerer: ApprovalAnswerer(client: notifications, ledger: AnswerLedger(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))),
                             commands: CommandClient(http: server))
  }

  @Test(arguments: ReviewKind.allCases) func nothingSettlesBeforeTheServerAnswersAndASecondPressSendsNothing(_ kind: ReviewKind) async throws {
    let server = ScriptedServer()
    server.on(read, ReviewFixtures.reply([kind.row()]), ReviewFixtures.reply([kind.row(kind.accepted)]))
    server.hold(kind.yesPath)
    server.on(kind.yesPath, AskFixtures.receipt(kind.row(kind.accepted)))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    let pressed = Task { await store.answer(card, kind.yes) }
    await server.waitForHeld()
    #expect(store.activity(for: card.id).busy == .answering(kind.yes) && store.pending.count == 1)
    await store.answer(card, kind.no)
    server.release()
    await pressed.value
    #expect(store.pending.isEmpty && server.sent.filter { $0.httpMethod == "POST" }.count == 1)
  }

  @Test(arguments: ReviewKind.allCases) func checkAgainOnlyReadsAndOnlyASuccessfulReadFreesTheCard(_ kind: ReviewKind) async throws {
    let server = ScriptedServer()
    let waiting = ReviewFixtures.reply([kind.row()])
    server.on(read, waiting, .failure(.unreachable), .failure(.unreachable), .failure(.unreachable), waiting)
    server.on(kind.yesPath, .failure(.unreachable))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.answer(card, kind.yes)
    #expect(store.activity(for: card.id).notice == .unknown)
    await store.answer(card, kind.yes)
    await store.checkAgain(card)
    #expect(store.activity(for: card.id).notice == .unknown)
    await store.checkAgain(card)
    #expect(store.activity(for: card.id).notice == nil)
    #expect(server.requests(kind.yesPath).count == 1)
  }

  @Test func anEditedSkillIsKeptUntilItIsSaved() async throws {
    let server = ScriptedServer()
    server.on(read, ReviewFixtures.reply([ReviewKind.skill.row()]), ReviewFixtures.reply([ReviewKind.skill.row()]), ReviewFixtures.reply([ReviewKind.skill.row("approved")]))
    server.on(ReviewKind.skill.yesPath, AskFixtures.refusal("At most 100 skills."), AskFixtures.receipt(ReviewFixtures.skill(status: "approved")))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    guard case .skill(let ask) = card.content else { Issue.record("Expected a skill"); return }
    var edit = ask.draft
    edit.name = "Bills"
    store.keep(edit.entry, for: card)
    await store.answer(card, .saveSkill(edit.changes(from: ask.draft)))
    #expect(store.activity(for: card.id).notice == .refused("At most 100 skills.") && SkillEdit(entry: store.entry(for: card)) == edit)
    await store.answer(card, .saveSkill(edit.changes(from: ask.draft)))
    #expect(store.entry(for: card).isEmpty && store.slots(bot: "PA", zone: .gmt, notBefore: nil).map(\.id) == ["skill-sk1"])
  }

  @Test func noticesSayWhatChangedForTheirKind() {
    #expect(CardNotice.changed.text(for: ReviewKind.skill.card) == "This skill draft changed since you opened it. Read it again, then decide.")
    #expect(CardNotice.changed.text(for: ReviewKind.preference.card) == "This setting changed since you opened it. Read it again, then decide.")
    #expect(CardNotice.changed.text(for: ReviewKind.sheet.card) == "This approval changed since you opened it. Read it again, then decide.")
    #expect(CardNotice.changed.text(for: ReviewFixtures.card(ReviewKind.rule.row("denied"))) == "This was already answered, so your answer wasn’t used.")
  }
}

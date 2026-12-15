import Foundation
import Testing
@testable import BotroomCore

@Suite struct AskCardParsingTests {
  private let british = Locale(identifier: "en_GB")
  private let utc = TimeZone(identifier: "UTC")!

  @Test func eachKindIsAnswerableAndNoLongerHandsOff() throws {
    let question = AskFixtures.card("intentQuestions", AskFixtures.question(step: 1, revision: 4, answers: ["Band C"]))
    guard case .question(let ask) = question.content else { Issue.record("Expected a question"); return }
    #expect(question.id == "intent-q1" && question.source == .question && question.revision == 4 && question.fingerprint == "fq")
    #expect(ask.current?.text == "Which month?" && ask.step == 1 && ask.questions[0].options == ["Band C", "Band D"])
    guard case .timezone(let zone) = AskFixtures.card("settingCards", AskFixtures.setting()).content else { Issue.record("Expected a setting"); return }
    #expect(zone.initial == "Africa/Johannesburg" && zone.current == "Europe/London")
    let changeRow: [String: Any] = [
      "id": "sc1", "chatId": "c1", "setting": "change", "status": "pending",
      "change": ["setting": "apple_health", "title": "Connect Apple Health", "reason": "Read your sleep data.", "input": ["enabled": true]],
    ]
    guard case .settingChange(let settingChange) = AskFixtures.card("settingCards", changeRow).content else { Issue.record("Expected a setting change"); return }
    #expect(settingChange.setting == "apple_health" && settingChange.title == "Connect Apple Health" && settingChange.isAppleHealthEnable && settingChange.applyLabel == "Connect Apple Health" && settingChange.homeSection == "apple-health")
    let openRow: [String: Any] = [
      "id": "sc2", "chatId": "c1", "setting": "change", "status": "pending",
      "change": ["setting": "open_settings", "title": "Connect Home Assistant", "reason": "Add your Home Assistant token.", "input": ["section": "home-assistant", "actionLabel": "Open Home Assistant"]],
    ]
    guard case .settingChange(let openSetting) = AskFixtures.card("settingCards", openRow).content else { Issue.record("Expected an open_settings change"); return }
    #expect(openSetting.isOpenOnly && openSetting.homeSection == "home-assistant" && openSetting.applyLabel == "Open Home Assistant")
    guard case .schedule(let schedule) = AskFixtures.card("scheduleProposals", AskFixtures.schedule()).content else { Issue.record("Expected a schedule"); return }
    #expect(schedule.timing() == "Weekdays at 08:30 · Europe/London" && !schedule.hasPassed)
    guard case .scheduleChange(let change) = AskFixtures.card("scheduleChanges", AskFixtures.change()).content else { Issue.record("Expected a change"); return }
    #expect(change.target == "PA" && change.canDecide && change.count == "2 schedule changes")
    #expect(change.changes.map { "\($0.verb) \($0.detail(workspaceZone: change.workspaceZone))" } == ["Change Daily at 08:00 → Daily at 09:00", "Delete Daily at 08:00"])
  }

  @Test func aCardTheAppCannotDescribeHandsOffInsteadOfShowingButtons() {
    var otherSetting = AskFixtures.setting()
    otherSetting["setting"] = "theme"
    var noFingerprint = AskFixtures.question()
    noFingerprint["fingerprint"] = nil
    let cards = [
      AskFixtures.card("settingCards", otherSetting),
      AskFixtures.card("intentQuestions", noFingerprint),
      AskFixtures.card("intentQuestions", AskFixtures.question(step: 2)),
      AskFixtures.card("scheduleProposals", AskFixtures.schedule(spec: ["type": "lunar"])),
      AskFixtures.card("scheduleProposals", AskFixtures.schedule(spec: ["type": "weekly", "days": ["Monday"], "time": "08:00"])),
      AskFixtures.card("scheduleProposals", AskFixtures.schedule(spec: ["type": "arrival_watch", "everyMinutes": 5, "label": "x", "source": ["tool": "shell"]])),
      AskFixtures.card("scheduleChanges", AskFixtures.change(changes: [["scheduleId": "a", "action": "explode", "before": ["prompt": "x", "spec": ["type": "interval", "minutes": 5]]]])),
    ]
    for card in cards {
      guard case .handOff = card.content else { Issue.record("Expected a hand-off for \(card.id)"); continue }
    }
    #expect(cards.allSatisfy { $0.source == .other })
  }

  @Test func aCredentialTheAppCannotDescribeHandsOff() throws {
    let set = try #require(DecisionCardSet.decode(CardFixtures.workspace(extra: ["credentialRequests": [["id": "k", "status": "pending"]]])))
    #expect(set.cards.map(\.id) == ["credential-k"])
    #expect(set.cards.allSatisfy { if case .handOff = $0.content { true } else { false } })
  }

  @Test func scheduleWordsMatchTheWeb() throws {
    func words(_ spec: [String: Any], zone: String? = nil) throws -> String { try #require(ScheduleSpec(spec)).words(workspaceZone: zone, device: utc, locale: british) }
    #expect(try words(["type": "daily", "time": "08:00", "timezone": "Asia/Tokyo"], zone: "Europe/London") == "Daily at 08:00 · Asia/Tokyo")
    #expect(try words(["type": "daily", "time": "08:00", "timezone": "Europe/London"], zone: "Europe/London") == "Daily at 08:00")
    #expect(try words(["type": "weekly", "days": [0, 6], "time": "10:00"]) == "Weekends at 10:00")
    #expect(try words(["type": "weekly", "days": [1, 2, 3], "time": "10:00"]) == "Mon–Wed at 10:00")
    #expect(try words(["type": "weekly", "days": [1, 4], "time": "10:00"]) == "Mon, Thu at 10:00")
    #expect(try words(["type": "monthly", "day": "last", "time": "10:00"]) == "Monthly on the last day at 10:00")
    #expect(try words(["type": "monthly", "day": 22, "time": "10:00"]) == "Monthly on the 22nd at 10:00")
    #expect(try words(["type": "monthly", "day": 12, "time": "10:00"]) == "Monthly on the 12th at 10:00")
    #expect(try words(["type": "interval", "minutes": 120]) == "Every 2 hours")
    #expect(try words(["type": "interval", "minutes": 30, "days": [1, 2, 3, 4, 5], "start": "08:00", "end": "18:00", "timezone": "Europe/London"]) == "Every 30 minutes · Weekdays 08:00–18:00 · Europe/London")
    let mail: [String: Any] = ["type": "arrival_watch", "everyMinutes": 60, "label": "bk@example.com",
                               "source": ["tool": "mail_search", "args": ["query": ["from": "the school", "subject": "Trips"]]], "standing": ["mail_archive", "rm_rf"]]
    guard case .watch(let watch) = try #require(ScheduleSpec(mail)) else { Issue.record("Expected a watch"); return }
    #expect(watch.arrival == "new mail in bk@example.com from the school about “Trips”" && watch.rhythm == "every hour" && watch.kind == "mail watch")
    #expect(watch.standingSentence == "It will also do these on its own: archive the mail. Each is recorded and you can undo it. It will ask before anything else.")
  }

  @Test func aOneTimeScheduleNamesTheDeviceZoneAndAnIntervalCountsFromApproval() throws {
    let once = ScheduleAsk(prompt: "x", spec: try #require(ScheduleSpec(["type": "once", "at": "2026-12-02T09:00:00.000Z"])), occurrences: [], saved: nil)
    let london = once.timing(device: try #require(TimeZone(identifier: "Europe/London")), locale: british)
    let tokyo = once.timing(device: try #require(TimeZone(identifier: "Asia/Tokyo")), locale: british)
    #expect(london.hasPrefix("Once · 2 Dec 2026") && london.contains("9:00") && london.hasSuffix("(Europe/London)"))
    #expect(tokyo.contains("18:00") && tokyo.hasSuffix("(Asia/Tokyo)"))
    #expect(once.hasPassed)
    let daily = ScheduleAsk(prompt: "x", spec: .daily(time: "08:00", timezone: "Asia/Tokyo"), occurrences: [Date(timeIntervalSince1970: 1_700_000_000)], saved: nil)
    #expect(daily.nextRuns(device: utc, locale: british).first?.hasPrefix("15 Nov 2023") == true, "A daily schedule shows its own zone.")
    let interval = ScheduleAsk(prompt: "x", spec: .interval(minutes: 20, window: nil), occurrences: [.now], saved: nil)
    #expect(interval.nextRuns() == ["20 minutes after approval", "40 minutes after approval", "60 minutes after approval"])
  }

  @Test func settledCardsLeaveTheWebsLines() throws {
    func record(_ key: String, _ row: [String: Any], schedules: [[String: Any]] = []) throws -> CardRecordLine {
      try #require(AskFixtures.card(key, row, schedules: schedules).record(bot: "PA", zone: utc, locale: british))
    }
    let answered = try record("intentQuestions", AskFixtures.question(status: "answered", step: 2, answers: ["Band C", "May"], delivery: "pending"))
    #expect(answered.text == "You answered: Band C · May · 22:13" && answered.detail == "Waiting to continue the original task.")
    #expect(try record("intentQuestions", AskFixtures.question(status: "cancelled")).text == "You cancelled the question · 22:13")
    #expect(try record("intentQuestions", AskFixtures.question(status: "invalidated")).text == "Question no longer applies · 22:13")
    #expect(try record("intentQuestions", AskFixtures.question(status: "expired")).text == "Question expired · 22:13")
    var saved = AskFixtures.setting(status: "answered", saved: "Asia/Tokyo")
    saved["proposalId"] = "p"
    let zone = try record("settingCards", saved)
    #expect(zone.text == "Timezone saved: Asia/Tokyo" && zone.detail == "The reminder is still awaiting approval.")
    #expect(try record("settingCards", AskFixtures.setting(status: "cancelled")).detail == "No setting changed and no reminder was prepared.")
    let appliedHealth: [String: Any] = [
      "id": "sc1", "chatId": "c1", "setting": "change", "status": "answered",
      "change": ["setting": "apple_health", "title": "Connect Apple Health", "reason": "Read your sleep.", "input": ["enabled": true]],
    ]
    let healthLine = try record("settingCards", appliedHealth)
    #expect(healthLine.text == "Setting changed: Connect Apple Health" && healthLine.settings == "apple-health" && healthLine.settingsLabel == "Open Apple Health")
    var cancelledHealth = appliedHealth
    cancelledHealth["status"] = "cancelled"
    #expect(try record("settingCards", cancelledHealth).text == "Setting change cancelled: Connect Apple Health")
    let approved = try record("scheduleProposals", AskFixtures.schedule(status: "approved", occurrences: []),
                              schedules: [["id": "x", "chatId": "c1", "prompt": "Send me the day’s plan", "nextDue": 1_700_000_000_000]])
    #expect(approved.text == "You approved a schedule: Send me the day’s plan · Weekdays at 08:30 · Europe/London")
    #expect(approved.detail?.hasPrefix("Saved. Next run Tue") == true && approved.detail?.hasSuffix("The result posts in this conversation.") == true)
    #expect(approved.panel == CardRecordLine.PanelLink(tab: "details", label: "Manage schedules"))
    let watch = try record("scheduleProposals", AskFixtures.schedule(status: "approved", spec: [
      "type": "arrival_watch", "everyMinutes": 60, "label": "bk@example.com",
      "source": ["tool": "mail_search", "args": ["query": ["from": "school"]]],
    ]))
    #expect(watch.panel == CardRecordLine.PanelLink(tab: "work", label: "Open Work"))
    #expect(try record("scheduleProposals", AskFixtures.schedule(status: "denied")).detail == "No schedule was created.")
    let changed = try record("scheduleChanges", AskFixtures.change(status: "applied"))
    #expect(changed.text == "You approved 2 schedule changes: PA’s schedules · 22:13")
    #expect(changed.panel == CardRecordLine.PanelLink(botId: "pa", tab: "details", label: "Open PA"))
    #expect(try record("scheduleChanges", AskFixtures.change(status: "stale")).detail == "A schedule changed after this was proposed, so nothing was changed.")
  }

  @Test func anAnswerIsLimitedLikeTheServersAndNeverSplitsACharacter() {
    #expect(QuestionAsk.limited(String(repeating: "a", count: 1200)).utf16.count == 1000)
    let emoji = String(repeating: "a", count: 999) + "👩‍🚀"
    #expect(QuestionAsk.limited(emoji) == String(repeating: "a", count: 999))
  }
}

@Suite struct AskAnswerTests {
  private let read = "GET /api/v1/workspace"
  private let questionPath = "POST /api/v1/chats/c1/questions/q1/answer"
  private let settingPath = "POST /api/v1/chats/c1/setting-cards/s1/answer"
  private let cancelPath = "POST /api/v1/chats/c1/setting-cards/s1/cancel"
  private let schedulePath = "POST /api/v1/schedule-proposals/sp1/decision"
  private let changePath = "POST /api/v1/schedule-changes/sc1/decision"

  private func send(_ server: ScriptedServer, _ card: DecisionCard, _ answer: CardAnswer) async -> AskResult {
    let answerer = ApprovalAnswerer(client: NotificationsClient(http: server), ledger: AnswerLedger(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
    return await answerer.answer(ask: card, answer, chatId: "c1", profile: CardFixtures.profile, cookie: "tok")
  }

  @Test func aQuestionCarriesItsFingerprintAndRevisionAndTheReceiptSettlesIt() async throws {
    let server = ScriptedServer()
    server.on(questionPath, AskFixtures.receipt(AskFixtures.question(step: 1, revision: 1, answers: ["Band C"])))
    let result = await send(server, AskFixtures.card("intentQuestions", AskFixtures.question()), .answer(" Band C "))
    #expect(result.outcome == .settled && result.card?.isPending == true)
    let body = server.json(try #require(server.requests(questionPath).first))
    #expect(body["fingerprint"] as? String == "fq" && body["expectedRevision"] as? Int == 0 && body["action"] as? String == "answer" && body["answer"] as? String == " Band C ")
    #expect(server.requests(read).isEmpty)
  }

  @Test func backAndCancelSendNoAnswer() async throws {
    let server = ScriptedServer()
    server.on(questionPath, AskFixtures.receipt(AskFixtures.question(step: 0, revision: 2, answers: ["Band C"])), AskFixtures.receipt(AskFixtures.question(status: "cancelled", revision: 3)))
    let second = AskFixtures.card("intentQuestions", AskFixtures.question(step: 1, revision: 1, answers: ["Band C"]))
    #expect(await send(server, second, .back).outcome == .settled)
    #expect(await send(server, second, .cancelQuestion).outcome == .settled)
    let bodies = server.requests(questionPath).map { server.json($0) }
    #expect(bodies.map { $0["action"] as? String } == ["back", "cancel"])
    #expect(bodies.allSatisfy { $0["answer"] == nil })
  }

  @Test func eachKindPostsItsOwnAnswerOnce() async throws {
    let server = ScriptedServer()
    server.on(settingPath, AskFixtures.receipt(AskFixtures.setting(status: "answered", saved: "Asia/Tokyo")))
    server.on(cancelPath, ScriptedServer.ok(#"{"cancelled":true}"#))
    server.on(schedulePath, ScriptedServer.ok(#"{"schedule":null,"approved":false}"#))
    server.on(changePath, AskFixtures.receipt(AskFixtures.change(status: "applied")))
    let setting = AskFixtures.card("settingCards", AskFixtures.setting())
    #expect(await send(server, setting, .timezone("Asia/Tokyo")).outcome == .settled)
    #expect(await send(server, setting, .cancelTimezone).outcome == .settled)
    #expect(await send(server, AskFixtures.card("scheduleProposals", AskFixtures.schedule()), .schedule(false)).outcome == .settled)
    #expect(await send(server, AskFixtures.card("scheduleChanges", AskFixtures.change()), .scheduleChange(true)).outcome == .settled)
    #expect(server.json(try #require(server.requests(settingPath).first))["timezone"] as? String == "Asia/Tokyo")
    #expect(server.json(try #require(server.requests(schedulePath).first))["approved"] as? Bool == false)
    #expect(server.json(try #require(server.requests(changePath).first))["approved"] as? Bool == true)
    #expect(server.sent.count == 4)
  }

  @Test(arguments: [0, 1, 2, 3]) func aLostReplyIsReadBackAndNeverSentAgain(_ kind: Int) async {
    let server = ScriptedServer()
    let (path, key, before, after, answer): (String, String, [String: Any], [String: Any], CardAnswer) = switch kind {
    case 0: (questionPath, "intentQuestions", AskFixtures.question(), AskFixtures.question(step: 1, revision: 1, answers: ["Band C"]), .answer("Band C"))
    case 1: (settingPath, "settingCards", AskFixtures.setting(), AskFixtures.setting(status: "answered", saved: "Asia/Tokyo"), .timezone("Asia/Tokyo"))
    case 2: (schedulePath, "scheduleProposals", AskFixtures.schedule(), AskFixtures.schedule(status: "approved", occurrences: []), .schedule(true))
    default: (changePath, "scheduleChanges", AskFixtures.change(), AskFixtures.change(status: "denied"), .scheduleChange(false))
    }
    server.on(path, kind.isMultiple(of: 2) ? .failure(.unreachable) : ScriptedServer.error(503, "unavailable"))
    server.on(read, AskFixtures.reply(key, [after]))
    #expect(await send(server, AskFixtures.card(key, before), answer).outcome == .settled)
    #expect(server.requests(path).count == 1)
  }

  @Test func aLostReplyThatCannotBeReadBackIsUnknown() async {
    let server = ScriptedServer()
    server.on(schedulePath, ScriptedServer.error(503, "unavailable"))
    server.on(read, .failure(.unreachable))
    #expect(await send(server, AskFixtures.card("scheduleProposals", AskFixtures.schedule()), .schedule(true)).outcome == .unknown)
    #expect(server.requests(schedulePath).count == 1)
  }

  @Test func aCardAnsweredOrMovedOnElsewhereIsChanged() async {
    let question = ScriptedServer()
    question.on(questionPath, AskFixtures.refusal("Question is stale, changed, expired, stopped or already answered."))
    question.on(read, AskFixtures.reply("intentQuestions", [AskFixtures.question(step: 1, revision: 1, answers: ["Band D"])]))
    #expect(await send(question, AskFixtures.card("intentQuestions", AskFixtures.question()), .answer("Band C")).outcome == .changed)

    let setting = ScriptedServer()
    setting.on(settingPath, AskFixtures.refusal("This setting card has already been answered or cancelled."))
    setting.on(read, AskFixtures.reply("settingCards", [AskFixtures.setting(status: "answered", saved: "Europe/Paris")]))
    #expect(await send(setting, AskFixtures.card("settingCards", AskFixtures.setting()), .timezone("Asia/Tokyo")).outcome == .changed)

    let schedule = ScriptedServer()
    schedule.on(schedulePath, AskFixtures.refusal("Pending schedule proposal not found."))
    schedule.on(read, AskFixtures.reply("scheduleProposals", [AskFixtures.schedule(status: "denied")]))
    #expect(await send(schedule, AskFixtures.card("scheduleProposals", AskFixtures.schedule()), .schedule(true)).outcome == .changed)

    let change = ScriptedServer()
    change.on(changePath, AskFixtures.refusal("A schedule changed after these changes were prepared. Nothing was changed.", status: 409))
    change.on(read, AskFixtures.reply("scheduleChanges", [AskFixtures.change(status: "stale")]))
    #expect(await send(change, AskFixtures.card("scheduleChanges", AskFixtures.change()), .scheduleChange(true)).outcome == .changed)
  }

  @Test func anExpiredQuestionAndAPassedScheduleAreExpired() async {
    let question = ScriptedServer()
    question.on(questionPath, AskFixtures.refusal("Question is stale."))
    question.on(read, AskFixtures.reply("intentQuestions", [AskFixtures.question(status: "expired")]))
    #expect(await send(question, AskFixtures.card("intentQuestions", AskFixtures.question()), .answer("Band C")).outcome == .expired)

    let schedule = ScriptedServer()
    schedule.on(schedulePath, AskFixtures.refusal("Schedule has no future occurrence."))
    schedule.on(read, AskFixtures.reply("scheduleProposals", [AskFixtures.schedule(occurrences: [])]))
    #expect(await send(schedule, AskFixtures.card("scheduleProposals", AskFixtures.schedule()), .schedule(true)).outcome == .expired)
  }

  @Test func aRefusalOnAStillWaitingCardShowsTheServersWords() async {
    let words = "Workspace timezone changed after this card was prepared. Use the currently saved zone or request a fresh change."
    let server = ScriptedServer()
    server.on(settingPath, AskFixtures.refusal(words))
    server.on(read, AskFixtures.reply("settingCards", [AskFixtures.setting(current: "Europe/Paris")]))
    let result = await send(server, AskFixtures.card("settingCards", AskFixtures.setting()), .timezone("Asia/Tokyo"))
    #expect(result.outcome == .failed && result.message == words)
  }

  @Test func offlineAndSignedOutAreNotReadBack() async {
    let server = ScriptedServer()
    server.on(schedulePath, .failure(.offline), ScriptedServer.error(401, "auth_required"))
    let card = AskFixtures.card("scheduleProposals", AskFixtures.schedule())
    #expect(await send(server, card, .schedule(true)).outcome == .failed)
    #expect(await send(server, card, .schedule(true)).outcome == .signedOut)
    #expect(server.requests(read).isEmpty)
  }
}

@MainActor @Suite struct AskCardStoreTests {
  private let read = "GET /api/v1/workspace"
  private let questionPath = "POST /api/v1/chats/c1/questions/q1/answer"
  private let schedulePath = "POST /api/v1/schedule-proposals/sp1/decision"

  private func store(_ server: ScriptedServer, held: Bool = false) -> DecisionCardStore {
    let notifications = NotificationsClient(http: server)
    return DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok", notifications: notifications,
                             answerer: ApprovalAnswerer(client: notifications, ledger: AnswerLedger(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))),
                             commands: CommandClient(http: server), isHeld: { held })
  }

  @Test func savingAStepShowsTheNextQuestionAndTheLastLeavesItsLine() async throws {
    let server = ScriptedServer()
    let next = AskFixtures.question(step: 1, revision: 1, answers: ["Band C"])
    let done = AskFixtures.question(status: "answered", step: 2, revision: 2, answers: ["Band C", "May"])
    server.on(read, AskFixtures.reply("intentQuestions", [AskFixtures.question()]), AskFixtures.reply("intentQuestions", [next]), AskFixtures.reply("intentQuestions", [done]))
    server.on(questionPath, AskFixtures.receipt(next), AskFixtures.receipt(done))
    let store = store(server)
    await store.refresh()
    let first = try #require(store.pending.first)
    store.keep("Band C", for: first)
    #expect(store.entry(for: first) == "Band C")
    await store.answer(first, .answer("Band C"))
    let second = try #require(store.pending.first)
    #expect(second.draftKey == "intent:q1:1" && store.entry(for: second).isEmpty && store.settledHere.isEmpty)
    await store.answer(second, .answer("May"))
    #expect(store.pending.isEmpty)
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil).map(\.id) == ["intent-q1"])
    #expect(server.requests(questionPath).map { server.json($0)["expectedRevision"] as? Int } == [0, 1])
  }

  @Test func nothingSettlesBeforeTheServerAnswersAndASecondPressSendsNothing() async throws {
    let server = ScriptedServer()
    server.on(read, AskFixtures.reply("scheduleProposals", [AskFixtures.schedule()]), AskFixtures.reply("scheduleProposals", [AskFixtures.schedule(status: "approved", occurrences: [])]))
    server.hold(schedulePath)
    server.on(schedulePath, ScriptedServer.ok(#"{"schedule":null,"approved":true}"#))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    let pressed = Task { await store.answer(card, .schedule(true)) }
    await server.waitForHeld()
    #expect(store.activity(for: card.id).busy == .answering(.schedule(true)) && store.pending.count == 1)
    await store.answer(card, .schedule(false))
    server.release()
    await pressed.value
    #expect(server.requests(schedulePath).count == 1 && store.pending.isEmpty)
    let slot = try #require(store.slots(bot: "PA", zone: .gmt, notBefore: nil).first)
    #expect(slot.at != nil)
  }

  @Test func afterAnUnknownAnswerOnlyASuccessfulCheckFreesTheCardAndItOnlyReads() async throws {
    let server = ScriptedServer()
    let waiting = AskFixtures.reply("scheduleProposals", [AskFixtures.schedule()])
    server.on(read, waiting, .failure(.unreachable), .failure(.unreachable), .failure(.unreachable), waiting)
    server.on(schedulePath, .failure(.unreachable))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.answer(card, .schedule(true))
    #expect(store.activity(for: card.id).notice == .unknown)
    await store.answer(card, .schedule(true))
    await store.checkAgain(card)
    #expect(store.activity(for: card.id).notice == .unknown)
    await store.checkAgain(card)
    #expect(store.activity(for: card.id).notice == nil)
    #expect(server.requests(schedulePath).count == 1)
  }

  @Test func whileHeldNothingIsSentAndAComposerMessageLeavesTheQuestionOpen() async throws {
    let server = ScriptedServer()
    server.on(read, AskFixtures.reply("intentQuestions", [AskFixtures.question()]))
    server.on("POST /api/v1/chats/c1/messages", .result(HTTPResult(status: 202, headers: [:], body: Data())))
    let held = store(server, held: true)
    await held.refresh()
    await held.answer(try #require(held.pending.first), .answer("Band C"))
    _ = await CommandClient(http: server).submit(CardFixtures.address, cookie: "tok", chatId: "c1",
                                                 body: CommandClient.submitBody(operationId: CommandClient.newOperationId(), text: "Band C"))
    await held.refresh()
    #expect(held.pending.map(\.id) == ["intent-q1"])
    #expect(server.requests(questionPath).isEmpty)
  }

  @Test func anUndatedCardSettledBeforeThisVisitShowsNothing() async {
    let server = ScriptedServer()
    server.on(read, AskFixtures.reply("scheduleProposals", [AskFixtures.schedule(status: "approved", occurrences: [])]))
    let store = store(server)
    await store.refresh()
    #expect(store.slots(bot: "PA", zone: .gmt, notBefore: nil).isEmpty)
  }

  @Test func noticesSayWhatChangedForTheirKind() {
    let question = AskFixtures.card("intentQuestions", AskFixtures.question())
    #expect(CardNotice.changed.text(for: question) == "This question changed since you opened it. Read it again, then answer.")
    #expect(CardNotice.changed.text(for: AskFixtures.card("intentQuestions", AskFixtures.question(status: "answered"))) == "This was already answered, so your answer wasn’t used.")
    #expect(CardNotice.changed.text(for: AskFixtures.card("scheduleChanges", AskFixtures.change(status: "stale"))) == nil)
    #expect(CardNotice.changed.text(for: CardFixtures.card(CardFixtures.send())) == "This approval changed since you opened it. Read it again, then decide.")
  }

  @Test func applyingASettingChangeCardCallsEndpointAndConfirmsCard() async throws {
    let server = ScriptedServer()
    let pending: [String: Any] = [
      "id": "sc1", "chatId": "c1", "setting": "change", "status": "pending",
      "change": ["setting": "apple_health", "title": "Connect Apple Health", "reason": "Check your sleep.", "input": ["enabled": true]],
    ]
    var answered = pending
    answered["status"] = "answered"
    server.on(read, AskFixtures.reply("settingCards", [pending]), AskFixtures.reply("settingCards", [answered]))
    server.on("POST /api/v1/apple-health/config", ScriptedServer.ok(#"{"connected":true,"enabled":true}"#))
    server.on("POST /api/v1/chats/c1/setting-cards/sc1/answer", AskFixtures.receipt(answered))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    var opened: String?
    await store.applySettingChange(card) { opened = $0 }
    #expect(server.requests("POST /api/v1/apple-health/config").count == 1)
    #expect(server.requests("POST /api/v1/chats/c1/setting-cards/sc1/answer").count == 1)
    #expect(server.json(server.requests("POST /api/v1/chats/c1/setting-cards/sc1/answer")[0])["applied"] as? Bool == true)
    #expect(opened == "apple-health")
    #expect(store.pending.isEmpty)
  }
}

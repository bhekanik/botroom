import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct BotWorkStoreTests {
  private func store(_ server: PanelServer, _ desk: PanelDesk = PanelDesk()) -> BotWorkStore {
    BotWorkStore(botId: "b", access: PanelFixture.access(server), chatId: { _ in desk.chat }, openChat: { _ in desk.opened += 1; desk.chat = "chat-1"; return "chat-1" },
                 isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  private let daily: WireValue = .object(["type": .text("daily"), "time": .text("07:30"), "timezone": .text("Europe/London")])

  @Test func recentDeliveriesKeepThisBotsTenNewestInTheWebsWords() async throws {
    func line(_ id: String, bot: String = "b", source: String = "schedule", subject: String = "null", outcome: String = "accepted", code: String = "null", failure: String = "null", provider: String = "null") -> String {
      #"{"id":"\#(id)","botId":"\#(bot)","chatId":"c","source":"\#(source)","subject":\#(subject),"outcome":"\#(outcome)","reasonCode":\#(code),"failure":\#(failure),"provider":\#(provider),"at":1794528000000}"#
    }
    let lines = [line("1", subject: #""Run the \"Morning brief\" routine you had in Planner""#), line("2", source: "wake", subject: #""Book the train""#, outcome: "not_accepted", code: #""credits""#, provider: #""openai""#),
                 line("3", source: "helper", outcome: "unknown", failure: #""desk_deleted""#), line("4", source: "delegate", outcome: "not_accepted"), line("x", bot: "other"), #"{"id":"bad"}"#]
      + (5...12).map { line("\($0)") }
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(deliveries: lines.joined(separator: ","))]])
    let work = store(server)
    await work.refresh()
    let shown = try #require(work.value?.deliveries)
    #expect(shown.map(\.id) == ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"])
    let now = Date(timeIntervalSince1970: 1_794_528_000 + 7200)
    #expect(shown[0].title == "Morning brief" && shown[0].line(now: now) == "Schedule · Delivered · 2h\u{a0}ago" && !shown[0].failed)
    #expect(shown[1].title == "Book the train" && shown[1].line(now: now) == "Work check · OpenAI credits ran out · 2h\u{a0}ago" && shown[1].ending.step?.buttons == [.backup])
    #expect(shown[2].title == "A helper’s report" && shown[2].ending.sentence == "The conversation it was for no longer exists" && shown[2].failed)
    #expect(shown[3].title == "A teammate’s task" && shown[3].ending.sentence == "It did not arrive, and Botroom has no reason for it")
  }

  @Test func workReadsWithTheWebsWords() async throws {
    let item = #"{"id":"w","title":"Book the train","kind":"task","status":"active","doneWhen":"The seats are booked","nextAction":"Ask about times","waitingOn":"You","authority":"Within your rights","updated":1794528000000,"watch":{"id":"x","workItemId":"w","url":"https://rail.example.com/a","everyMinutes":30,"failures":2,"lastChanged":null},"ending":{"source":"wake","outcome":"not_accepted","reasonCode":"credits","failure":null,"provider":"openai","at":1794528000000}}"#
    let goal = #"{"id":"g","title":"Keep the garden","status":"active","doneWhen":"","authority":"Yours","updated":1794528000000,"goal":{"state":"limit","cardId":"c","spentMicros":2500000,"spendLimitMicros":5000000,"endsAt":1794700800000,"lines":[{"sink":"net.send","recipients":["jo@example.com"]},{"sink":"net.read","hosts":["bbc.co.uk"]}]}}"#
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(work: "\(item),\(goal),{}", schedules: PanelFixture.watch("m"))]])
    let work = store(server)
    await work.refresh()
    let value = try #require(work.value)
    #expect(value.items.map(\.id) == ["w", "g"] && value.items.map(\.state) == ["active", "Stopped at its limit"])
    let now = Date(timeIntervalSince1970: 1_794_528_000 + 7200)
    #expect(value.items[0].lines(zone: value.zone, now: now) == ["Next: Ask about times", "Waiting on: You", "Watching: rail.example.com · every 30 min · no change yet · 2 failed checks", "Within your rights · updated 2h"])
    #expect(value.items[1].lines(zone: value.zone, now: now).prefix(2).map { $0.hasSuffix("$2.50 of $5 spent") || $0 == "Can email jo@example.com, and read bbc.co.uk" } == [true, true])
    let ending = try #require(value.items[0].ending)
    #expect(ending.words(now: now) == "OpenAI credits ran out · 2h\u{a0}ago")
    #expect(ending.step?.text == "Pick another model now, or add a backup so this switches by itself." && ending.step?.buttons == [.backup])
    #expect(value.watches.first?.watch?.title == "Mail watch" && value.watches.first?.watch?.standingLine == "Does on its own: archive the mail")
    #expect(await server.posts.isEmpty)
  }

  @Test func workItemWakeTimeUsesWorkspaceTimeZoneAndShortenedFormat() async throws {
    let wakeItem = #"{"id":"w-wake","title":"Follow up","kind":"task","status":"open","doneWhen":"Replied","nextActionAt":1794528045000,"authority":"read","updated":1794528000000}"#
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(work: wakeItem)]])
    let work = store(server)
    await work.refresh()
    let item = try #require(work.value?.items.first)
    let ny = try #require(TimeZone(identifier: "America/New_York"))
    let tokyo = try #require(TimeZone(identifier: "Asia/Tokyo"))
    let locale = Locale(identifier: "en_GB")
    let nyWake = try #require(item.lines(zone: ny, now: Date(timeIntervalSince1970: 1_794_528_000), locale: locale).first { $0.hasPrefix("Wake: ") })
    let tokyoWake = try #require(item.lines(zone: tokyo, now: Date(timeIntervalSince1970: 1_794_528_000), locale: locale).first { $0.hasPrefix("Wake: ") })
    #expect(nyWake != tokyoWake)
    #expect(!nyWake.contains(":45"))
    #expect(nyWake.contains("19:00"))
    #expect(tokyoWake.contains("9:00"))
  }

  @Test func everyFailureReasonOfTheContractHasItsWords() throws {
    let root = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../../../../contracts/display/failure-reasons.ts")
    let source = try String(contentsOf: root.standardizedFileURL, encoding: .utf8)
    let table = try #require(source.components(separatedBy: "} as const satisfies").first)
    let codes = table.matches(of: /(?m)^  ([a-z_]+): \{$/).map { String($0.1) }
    #expect(Set(codes) == Set(FailureReasons.table.keys) && codes.count > 25)
    let flat = source.replacing(/\s+/, with: " ")
    for (code, reason) in FailureReasons.table {
      #expect(flat.contains("'\(reason.sentence)'"), "\(code)")
      if let step = reason.step {
        let field = code == "credits" ? "textWithoutBilling" : "text"
        #expect(flat.contains("\(field): '\(step)'"), "\(code)")
      }
    }
    for provider in ["openai", "openrouter", "anthropic"] {
      let ending = DeliveryEnding(outcome: "not_accepted", reasonCode: "credits", provider: provider)
      #expect(ending.step?.text == "Pick another model now, or add a backup so this switches by itself.")
      #expect(ending.step?.buttons == [.backup])
    }
  }

  @Test func aLostPauseIsReadBackAndNeverSentTwice() async throws {
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: PanelFixture.watch("m")), PanelFixture.page(schedules: PanelFixture.watch("m", enabled: false))],
                              "POST /api/v1/schedules/m/enabled": [.lost]])
    let work = store(server)
    await work.refresh()
    let held = try #require(work.value?.watches.first)
    #expect(await work.setEnabled(held, false) == .done)
    #expect(await work.setEnabled(held, false) == .done)
    #expect(await server.posts == ["/api/v1/schedules/m/enabled"])
    #expect(try await server.body("/api/v1/schedules/m/enabled") == #"{"enabled":false}"#)
  }

  @Test func aLostChangeThatDidNotLandSaysSoAndOneThatCannotBeReadIsNotCalledDone() async throws {
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: PanelFixture.watch("m"))], "POST /api/v1/schedules/m/delete": [.lost]])
    let work = store(server)
    await work.refresh()
    #expect(await work.removeWatch(try #require(work.value?.watches.first)) == .refused(PreferenceRequest.unreachable))
    #expect(work.problems["m"] == PreferenceRequest.unreachable && work.value?.watches.count == 1)

    let gone = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: PanelFixture.watch("m")), .lost], "POST /api/v1/schedules/m/delete": [.lost]])
    let other = store(gone)
    await other.refresh()
    #expect(await other.removeWatch(try #require(other.value?.watches.first)) == .refused(BotWorkStore.unconfirmed))
    #expect(await gone.posts.count == 1)
  }

  @Test func standingSendsTheRevisionThePersonSawAndAStaleOneIsRefused() async throws {
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: PanelFixture.watch("m", revision: 5))],
                              "POST /api/v1/schedules/m/standing": [PanelFixture.refused("This schedule changed since you opened it.", status: 409), PanelFixture.ok(#"{"changed":true}"#)]])
    let work = store(server)
    await work.refresh()
    let opened = try #require(work.value?.watches.first)
    #expect(await work.setStanding(opened, ["calendar_hold", "mail_archive", "not_a_tool"]) == .refused("This schedule changed since you opened it."))
    #expect(try await server.body("/api/v1/schedules/m/standing") == #"{"expectedRevision":5,"standing":["mail_archive","calendar_hold"]}"#)
    #expect(work.problems["m"] == "This schedule changed since you opened it.")
  }

  @Test func onlyThePersonWhoSetItUpChangesAWatch() async throws {
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(mine: false, schedules: PanelFixture.watch("m", yours: false))]])
    let work = store(server)
    await work.refresh()
    let watch = try #require(work.value?.watches.first)
    #expect(await work.removeWatch(watch) == .refused(BotWorkStore.notYours))
    #expect(await work.setStanding(watch, []) == .refused(BotWorkStore.notYours))
    #expect(await work.edit(watch, "x", daily) == .refused(BotWorkStore.notYours))
    #expect(await work.delete(watch) == .refused(BotWorkStore.notYours))
    #expect(await work.runNow(watch) == .dropped)
    #expect(await server.posts.isEmpty)
  }

  @Test func aNewScheduleIsReadBackByItsWordsAndKeepsItsRequest() async throws {
    let made = PanelFixture.schedule("new", prompt: "Plan", spec: #"{"type":"daily","time":"07:30","timezone":"Europe/London"}"#, revision: 1)
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(), PanelFixture.page(schedules: made)], "POST /api/v1/chats/chat-1/schedules": [.lost]])
    let work = store(server)
    await work.refresh()
    #expect(await work.create("Plan", daily, requestId: "request-1") == .done)
    #expect(work.notice?.words == "Schedule created")
    #expect(try await server.body("/api/v1/chats/chat-1/schedules")
      == #"{"confirmed":true,"prompt":"Plan","requestId":"request-1","spec":{"time":"07:30","timezone":"Europe/London","type":"daily"}}"#)

    let old = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: made)], "POST /api/v1/chats/chat-1/schedules": [.lost]])
    let twin = store(old)
    await twin.refresh()
    #expect(await twin.create("Plan", daily, requestId: "request-2") == .refused(PreferenceRequest.unreachable), "A schedule that was already there is not the new one.")
    #expect(await old.posts.count == 1)
  }

  @Test func schedulingOpensTheConversationFirst() async throws {
    let desk = PanelDesk()
    desk.chat = nil
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page()], "POST /api/v1/chats/chat-1/schedules": [PanelFixture.ok(#"{"replayed":false}"#)]])
    let work = store(server, desk)
    #expect(await work.create("Plan", daily, requestId: "request-1") == .done)
    #expect(desk.opened == 1)
    #expect(await server.posts == ["/api/v1/chats/chat-1/schedules"])
  }

  @Test func anEditSendsItsRevisionAndUndoNamesItsAudit() async throws {
    let path = "/api/v1/schedules/s/edit"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: PanelFixture.schedule("s"))],
                              "POST \(path)": [PanelFixture.ok(#"{"changed":true,"auditId":41,"revision":41}"#)], "POST /api/v1/preferences/undo": [PanelFixture.ok("{}")]])
    let work = store(server)
    await work.refresh()
    let opened = try #require(work.value?.schedules.first)
    #expect(await work.edit(opened, "Plan", daily) == .done)
    #expect(work.notice == ProfileNotice(words: "Schedule saved", canUndo: true))
    #expect(try await server.body(path).contains(#""expectedRevision":3"#))
    #expect(await work.undoLast() == .done)
    #expect(try await server.body("/api/v1/preferences/undo") == #"{"botId":"b","expectedRevision":41,"id":41}"#)
    #expect(await work.undoLast() == .dropped)
  }

  @Test func aLostEditNeedsANewerRevisionWithTheSameWords() async throws {
    let before = PanelFixture.page(schedules: PanelFixture.schedule("s"))
    let server = PanelServer([PanelFixture.workspace: [before, PanelFixture.page(schedules: PanelFixture.schedule("s", prompt: "Plan", spec: #"{"type":"daily","time":"07:30","timezone":"Europe/London"}"#, revision: 9))],
                              "POST /api/v1/schedules/s/edit": [.lost]])
    let work = store(server)
    await work.refresh()
    #expect(await work.edit(try #require(work.value?.schedules.first), "Plan", daily) == .done)
    #expect(work.notice == ProfileNotice(words: "Schedule saved", canUndo: false))
    #expect(await server.posts.count == 1)
  }

  @Test func aLostRunKeepsItsOperationAndARefusedOneDoesNot() async throws {
    let path = "/api/v1/schedules/s/run"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: PanelFixture.schedule("s"))],
                              "POST \(path)": [.lost, PanelFixture.ok(#"{"scheduleId":"s","occurrenceId":"o","replayed":true}"#), PanelFixture.refused("Nothing ran."), .lost]])
    let work = store(server)
    await work.refresh()
    let schedule = try #require(work.value?.schedules.first)
    #expect(await work.runNow(schedule) == .unconfirmed)
    #expect(work.problems["s"] == "Couldn’t confirm the run. Press Run now to check the same request.")
    #expect(await work.runNow(schedule) == .started)
    #expect(try await server.body(path, 0) == server.body(path, 1))
    #expect(await work.runNow(schedule) == .refused("Nothing ran.") && work.problems["s"] == "Couldn’t run it now. Nothing ran.")
    #expect(await work.runNow(schedule) == .unconfirmed)
    #expect(try await server.body(path, 2) != server.body(path, 3))
  }

  @Test func signOutDropsALateAnswer() async throws {
    let desk = PanelDesk()
    let path = "POST /api/v1/schedules/m/enabled"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: PanelFixture.watch("m"))], path: [PanelFixture.ok("{}")]], holding: [path])
    let work = store(server, desk)
    await work.refresh()
    let watch = try #require(work.value?.watches.first)
    async let change = work.setEnabled(watch, false)
    await server.waitForHold()
    work.suspend()
    desk.current = false
    await server.release()
    #expect(await change == .dropped)
    #expect(work.notice == nil && work.pending == nil && work.problems.isEmpty)

    let ended = PanelDesk()
    let refused = store(PanelServer([PanelFixture.workspace: [PanelFixture.signedOut]]), ended)
    await refused.refresh()
    #expect(ended.ended)
  }

  @Test func theFormMakesTheWebsSpecs() throws {
    var form = ScheduleForm(zone: "Europe/London", now: Date(timeIntervalSince1970: 1_794_528_100))
    #expect(form.at.timeIntervalSince1970.truncatingRemainder(dividingBy: 3600) == 0 && form.at.timeIntervalSince1970 > 1_794_528_100)
    #expect(form.spec()?.words(workspaceZone: "Europe/London") == "Daily at 09:00")
    form.kind = .weekly
    form.toggle(6); form.toggle(1)
    #expect(form.spec()?.words(workspaceZone: "Europe/London") == "Tue–Sat at 09:00")
    form.days = []
    #expect(throws: ScheduleForm.Problem(words: "Choose at least one day.")) { try form.body() }
    form.kind = .interval
    form.minutes = "4"
    #expect(throws: ScheduleForm.Problem(words: "Choose at least 5 minutes.")) { try form.body() }
    form.minutes = "120"
    #expect(form.spec()?.words() == "Every 2 hours")
    form.windowed = true; form.days = [1]; form.start = "22:00"; form.end = "22:00"
    #expect(throws: ScheduleForm.Problem(words: "Choose an end time different from the start.")) { try form.body() }
    form.end = "02:00"
    #expect(form.crossesMidnight && form.usesZone)
    form.kind = .monthly; form.day = "last"
    #expect(form.spec()?.words(workspaceZone: "Europe/London") == "Monthly on the last day at 09:00")
    form.kind = .once
    let once = try form.body()
    #expect(!form.usesZone)
    guard case .object(let fields) = once, case .text(let at)? = fields["at"] else { Issue.record("No moment"); return }
    #expect(at.hasSuffix(".000Z") && ScheduleSpec(wire: once) == .once(form.at))
    let spec = ScheduleSpec.weekly(days: [5, 1], time: "08:00", timezone: "Africa/Johannesburg")
    #expect(ScheduleForm(spec, zone: "UTC").zone == "Africa/Johannesburg" && ScheduleForm(spec, zone: "UTC").spec()?.means(spec) == true)
  }

  @Test func removingAWatchOffersUndoWithItsAuditId() async throws {
    let path = "/api/v1/schedules/m/delete"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(schedules: PanelFixture.watch("m")), PanelFixture.page()],
                              "POST \(path)": [PanelFixture.ok(#"{"changed":true,"auditId":73}"#)],
                              "POST /api/v1/preferences/undo": [PanelFixture.ok("{}")]])
    let work = store(server)
    await work.refresh()
    let watch = try #require(work.value?.watches.first)
    #expect(await work.removeWatch(watch) == .done)
    #expect(work.notice == ProfileNotice(words: "Watch removed", canUndo: true))
    #expect(await work.undoLast() == .done)
    #expect(try await server.body("/api/v1/preferences/undo") == #"{"botId":"b","expectedRevision":73,"id":73}"#)
  }

  @Test func workStatusesAuthoritiesAndGoalCardsUsePlainWords() async throws {
    let cards = [
      #"{"id":"card-1","chatId":"chat-1","payload":{"kind":"task","goal":{"workItemId":"g1"}}}"#,
      #"{"id":"card-2","chatId":"other","payload":{"kind":"task","goal":{"workItemId":"g2"}}}"#,
      #"{"id":"card-3","chatId":"chat-1","payload":{"kind":"tool","goal":{"workItemId":"g3"}}}"#,
    ].joined(separator: ",")
    let rows = [
      #"{"id":"o","title":"A","status":"open","doneWhen":"","authority":"read","updated":1794528000000}"#,
      #"{"id":"w","title":"B","status":"working","doneWhen":"","authority":"write","updated":1794528000000}"#,
      #"{"id":"p","title":"C","status":"pausing","doneWhen":"","authority":"none","updated":1794528000000,"goal":{"state":"active","spentMicros":0,"spendLimitMicros":1000000,"lines":[]}}"#,
      #"{"id":"q","title":"D","status":"paused","doneWhen":"","authority":"read","updated":1794528000000,"goal":{"state":"limit","spentMicros":0,"spendLimitMicros":1000000,"lines":[]}}"#,
      #"{"id":"d","title":"E","status":"done","doneWhen":"","authority":"custom_role","updated":1794528000000}"#,
      #"{"id":"c","title":"F","status":"closed","doneWhen":"","authority":"read","updated":1794528000000}"#,
      #"{"id":"f","title":"G","status":"failed","doneWhen":"","authority":"read","updated":1794528000000}"#,
      #"{"id":"x","title":"H","status":"cancelled","doneWhen":"","authority":"read","updated":1794528000000}"#,
    ].joined(separator: ",")
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(work: rows, policyCards: cards)]])
    let work = store(server)
    await work.refresh()
    let value = try #require(work.value)
    #expect(value.items.map(\.state) == ["Open", "Working", "Pausing", "Paused", "Done", "Closed", "Failed", "Cancelled"])
    let now = Date(timeIntervalSince1970: 1_794_528_000 + 3600)
    #expect(value.items[0].lines(zone: value.zone, now: now).last == "Read only · updated 1h")
    #expect(value.items[1].lines(zone: value.zone, now: now).last == "Can make approved changes · updated 1h")
    #expect(value.items[2].lines(zone: value.zone, now: now).last == "No special access · updated 1h")
    #expect(value.items[4].lines(zone: value.zone, now: now).last == "custom role · updated 1h")
    #expect(value.goalCards == ["g1": "policy-card-1"])
  }
}

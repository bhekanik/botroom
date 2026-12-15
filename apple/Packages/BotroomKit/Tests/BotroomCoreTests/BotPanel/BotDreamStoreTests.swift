import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct BotDreamStoreTests {
  private func store(_ server: PanelServer, _ desk: PanelDesk = PanelDesk()) -> BotDreamStore {
    BotDreamStore(botId: "b", access: PanelFixture.access(server), chatId: { _ in desk.chat }, openChat: { _ in desk.opened += 1; desk.chat = "chat-1"; return "chat-1" },
                  isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  private static let created = 1_794_528_000_000.0

  private static func job(_ id: String, status: String = "completed", report: String = #"{"covered":[],"skipped":[],"notes":[],"resolved":[]}"#, rollback: String = "null") -> String {
    #"{"id":"\#(id)","chatId":"chat-1","status":"\#(status)","created":\#(created),"deadline":\#(created + 600_000),"report":\#(report),"rollback":\#(rollback)}"#
  }

  private static func page(jobs: [String] = [], nightly: String = #"{"botId":"b","enabled":false,"spec":null,"nextDue":null}"#, dream: Bool = true, mine: Bool = true,
                           excluded: Bool = false, revision: Int = 2, limited: Bool = false) -> PanelServer.Answer {
    let held = dream ? #"{"jobs":[\#(jobs.joined(separator: ","))],"settings":\#(nightly)}"# : "null"
    return PanelFixture.ok(#"{"bots":[{"id":"b","name":"Planner","access":{"mine":\#(mine),"owner":"Sam","sharedWith":[],"limited":\#(limited),"groupOnly":false}}],"viewer":{"owner":true},"settings":{"timezone":"Europe/London"},"chats":[{"id":"chat-1","botId":"b","kind":"desk","access":{"mine":\#(mine)},"lifecycle":{"chatId":"chat-1","revision":\#(revision),"resolved":false,"pinned":false,"excluded":\#(excluded)}}],"dream":\#(held)}"#)
  }

  @Test func theSectionReadsWithTheWebsWords() async throws {
    let report = #"{"covered":[{"chatId":"chat-1","entryId":4},{"chatId":"chat-9","entryId":5},{"chatId":"chat-1","entryId":6}],"skipped":[{"chatId":"chat-2","reason":"empty"}],"notes":[{"id":"n1","title":"Trains","status":"added"},{"id":"n2","title":"","status":"changed"}],"resolved":[],"scope":{"botId":"b","totalChats":3,"visitedChats":["chat-1","chat-9"],"notVisited":1},"failure":{"phase":"reconcile","category":"timeout","message":"Took too long"},"selectedModel":{"provider":"openai","model":"gpt-5"}}"#
    let server = PanelServer([PanelFixture.workspace: [Self.page(jobs: [Self.job("d1", status: "failed", report: report, rollback: #"{"available":false,"noteCount":2,"undoneAt":null}"#)],
                                                                 nightly: #"{"botId":"b","enabled":true,"spec":{"type":"daily","time":"03:00","timezone":"Europe/London"},"nextDue":1}"#)]])
    let dream = store(server)
    await dream.refresh()
    let value = try #require(dream.value)
    #expect(value.nightly?.line == "Nightly at 03:00 · Europe/London" && value.nightly?.now == "Now: on at 03:00 · Europe/London")
    #expect(value.conversation?.help == "Included in Dreaming" && value.conversation?.action == "Exclude from Dreaming")
    #expect(value.showsDreamNow && value.running == nil)
    let job = try #require(value.lastReport)
    #expect(job.summary == ["2 of 3 chats read · 3 entries covered · 1 skipped", "2 note changes · 0 chats resolved", "Notes: Trains; n2",
                            "Dreaming didn’t finish.", "Took too long"])
    #expect(job.sources == ["chat-1", "chat-9"] && job.notes == "2 notes" && !job.modelUnavailable)
    let help = job.help(zone: "Europe/London", locale: Locale(identifier: "en_GB"))
    #expect(help.hasPrefix("Failed · ") && help.hasSuffix(" (Europe/London)"))
    #expect(job.raw.contains(#""status": "failed""#) && job.raw.contains(#""totalChats": 3"#) && job.raw.contains(#""phase": "reconcile""#) && job.raw.contains(#""category": "timeout""#))
  }

  @Test func aRunningDreamShowsItsProgressAndAnUndoneOneSaysSo() throws {
    let running = try #require(DreamJob(Self.object(Self.job("r", status: "running", report: #"{"covered":[],"skipped":[],"notes":[],"resolved":[],"reason":"Waiting for the model"}"#))))
    #expect(running.running && running.progress == "Reading new conversation entries" && running.reason == "Waiting for the model")
    #expect(running.elapsed(now: Date(timeIntervalSince1970: Self.created / 1000 + 75)) == "1m 15s")
    let waiting = try #require(DreamJob(Self.object(Self.job("w", status: "recovery_waiting"))))
    #expect(waiting.running && waiting.progress == "Waiting to recover")
    let undone = try #require(DreamJob(Self.object(Self.job("u", rollback: #"{"available":false,"noteCount":1,"undoneAt":\#(Self.created)}"#))))
    #expect(undone.notes == "note" && undone.undoneWords == "The note from that dream is undone.")
    #expect(undone.help(zone: "Europe/London", locale: Locale(identifier: "en_GB")).hasPrefix("Undone · "))
    let missing = try #require(DreamJob(Self.object(Self.job("m", status: "failed", report: #"{"covered":[],"skipped":[],"notes":[],"resolved":[],"failure":{"phase":"plan","category":"model_unavailable"}}"#))))
    #expect(missing.modelUnavailable && missing.summary.last == "Dreaming’s model isn’t available. Choose another in Models.")
    #expect(DreamJob(Self.object(Self.job("x", status: "some_state")))?.statusWord == "some state")
  }

  @Test func someoneElsesBotShowsTheOwnerRuleAndNoChatAsksToTalkFirst() async throws {
    let shared = store(PanelServer([PanelFixture.workspace: [Self.page(dream: false, mine: false)]]))
    await shared.refresh()
    let value = try #require(shared.value)
    #expect(!value.available && value.conversation == nil && value.ownerOnly == "Only Sam can change this." && value.showsDreamNow)

    let desk = PanelDesk()
    desk.chat = nil
    let server = PanelServer([PanelFixture.workspace: [Self.page(dream: false), Self.page()]])
    let fresh = store(server, desk)
    await fresh.refresh()
    #expect(fresh.value?.chatId == nil && fresh.value?.canStartChats == true && fresh.value?.showsDreamNow == false)
    #expect(await fresh.openConversation() == .done)
    #expect(desk.opened == 1 && fresh.value?.chatId == "chat-1" && fresh.value?.available == true)
  }

  @Test func aLostStartIsReadBackOnceAndTheNextPressAsksAboutTheSameRequest() async throws {
    let server = PanelServer([PanelFixture.workspace: [Self.page(), Self.page(), Self.page(), Self.page(jobs: [Self.job("d2", status: "running")])],
                              "POST /api/v1/chats/chat-1/dream": [.lost, PanelFixture.ok(Self.job("d2", status: "running"))]])
    let dream = store(server)
    await dream.refresh()
    #expect(await dream.start() == .refused(PreferenceRequest.unreachable))
    #expect(dream.problem == PreferenceRequest.unreachable)
    #expect(await server.posts == ["/api/v1/chats/chat-1/dream"])
    let first = try await server.body("/api/v1/chats/chat-1/dream")
    #expect(await dream.start() == .done)
    #expect(try await server.body("/api/v1/chats/chat-1/dream", 1) == first)
    #expect(dream.value?.running?.id == "d2")
  }

  @Test func aLostStartThatLandedCountsAsStartedAndTheNextPressMakesANewRequest() async throws {
    let server = PanelServer([PanelFixture.workspace: [Self.page(), Self.page(jobs: [Self.job("d3", status: "running")]), Self.page(jobs: [Self.job("d3", status: "running")]), Self.page(jobs: [Self.job("d3")])],
                              "POST /api/v1/chats/chat-1/dream": [.lost, PanelFixture.ok(Self.job("d4", status: "running"))]])
    let dream = store(server)
    await dream.refresh()
    #expect(await dream.start() == .done)
    #expect(await server.posts.count == 1)
    await dream.refresh()
    #expect(await dream.start() == .done)
    let again = try await server.body("/api/v1/chats/chat-1/dream", 1)
    #expect(try await again != server.body("/api/v1/chats/chat-1/dream", 0))
  }

  @Test func anUnsettledStartIsNotReusedOnceANewDreamHasShown() async throws {
    let server = PanelServer([PanelFixture.workspace: [Self.page(), Self.page(), Self.page(), Self.page(jobs: [Self.job("d5")]), Self.page(jobs: [Self.job("d5"), Self.job("d6", status: "running")])],
                              "POST /api/v1/chats/chat-1/dream": [.lost, PanelFixture.ok(Self.job("d6", status: "running"))]])
    let dream = store(server)
    await dream.refresh()
    #expect(await dream.start() == .refused(PreferenceRequest.unreachable))
    await dream.refresh()
    #expect(dream.value?.jobs.map(\.id) == ["d5"])
    #expect(await dream.start() == .done)
    #expect(try await server.body("/api/v1/chats/chat-1/dream", 1) != server.body("/api/v1/chats/chat-1/dream", 0))
  }

  @Test func exclusionSendsTheRevisionAndKeepsItsActionAfterALostReply() async throws {
    let server = PanelServer([PanelFixture.workspace: [Self.page(), Self.page(), Self.page(), Self.page(excluded: true, revision: 3)],
                              "POST /api/v1/chats/chat-1/dream/exclusion": [.lost, PanelFixture.ok(#"{"chatId":"chat-1","excluded":true,"revision":3}"#)]])
    let dream = store(server)
    await dream.refresh()
    #expect(await dream.setExcluded(true) == .refused(PreferenceRequest.unreachable))
    #expect(await dream.setExcluded(true) == .done)
    let first = try await server.body("/api/v1/chats/chat-1/dream/exclusion")
    #expect(first.contains(#""excluded":true,"expectedRevision":2"#) && first.contains(#""actionId":""#))
    #expect(try await server.body("/api/v1/chats/chat-1/dream/exclusion", 1) == first)
    #expect(dream.value?.conversation?.excluded == true && dream.value?.showsDreamNow == false)
  }

  @Test func undoAndStopAreReadBackAndARefusalKeepsTheServersWords() async throws {
    let undoable = Self.job("d5", rollback: #"{"available":true,"noteCount":3,"undoneAt":null}"#)
    let server = PanelServer([PanelFixture.workspace: [Self.page(jobs: [undoable]),
                                                        Self.page(jobs: [Self.job("d5", rollback: #"{"available":false,"noteCount":3,"undoneAt":1794528100000}"#)])],
                              "POST /api/v1/dream-jobs/d5/undo": [.lost]])
    let dream = store(server)
    await dream.refresh()
    #expect(await dream.undo(try #require(dream.value?.lastReport)) == .done)
    #expect(await server.posts == ["/api/v1/dream-jobs/d5/undo"] && dream.problem == nil)

    let refused = PanelServer([PanelFixture.workspace: [Self.page(jobs: [undoable])],
                               "POST /api/v1/dream-jobs/d5/undo": [PanelFixture.refused("The notes from that night have changed since. Not undone.", status: 409)]])
    let other = store(refused)
    await other.refresh()
    #expect(await other.undo(try #require(other.value?.lastReport)) == .refused("The notes from that night have changed since. Not undone."))
    #expect(other.problem == nil)

    let running = Self.job("d6", status: "running")
    let stopping = PanelServer([PanelFixture.workspace: [Self.page(jobs: [running]), Self.page(jobs: [Self.job("d6", status: "cancelled")])],
                                "POST /api/v1/dream-jobs/d6/stop": [.lost]])
    let stop = store(stopping)
    await stop.refresh()
    #expect(await stop.stop(try #require(stop.value?.running)) == .done)
    #expect(stop.value?.lastReport?.statusWord == "Stopped")
  }

  @Test func nightlyConfirmsOnlyThePreviewedTimeAndALostOneIsReadBack() async throws {
    let preview = #"{"id":"p1","botId":"b","spec":{"type":"daily","time":"02:30","timezone":"Europe/London"},"nextDue":1794540600000,"occurrences":[1794540600000,1794627000000,1794713400000],"limits":"Private only; one bounded pass per local day. No sharing or external work."}"#
    let on = #"{"botId":"b","enabled":true,"spec":{"type":"daily","time":"02:30","timezone":"Europe/London"},"nextDue":1794540600000}"#
    let server = PanelServer([PanelFixture.workspace: [Self.page(), Self.page(nightly: on)],
                              "POST /api/v1/bots/b/dream/preview": [PanelFixture.ok(preview)],
                              "POST /api/v1/bots/b/dream/configure": [.lost]])
    let dream = store(server)
    await dream.refresh()
    guard case .preview(let made) = await dream.preview("02:30") else { Issue.record("No preview"); return }
    #expect(made.lines(locale: Locale(identifier: "en_GB")).count == 4 && made.lines()[0] == "02:30 · Europe/London")
    #expect(try await server.body("/api/v1/bots/b/dream/preview") == #"{"time":"02:30"}"#)
    #expect(await dream.configure(made, time: "04:00") == .refused("Preview this bot’s configuration again."))
    #expect(await dream.configure(made, time: "02:30") == .done)
    #expect(try await server.body("/api/v1/bots/b/dream/configure") == #"{"confirmed":true,"previewId":"p1"}"#)
    #expect(dream.value?.nightly?.line == "Nightly at 02:30 · Europe/London")

    let off = PanelServer([PanelFixture.workspace: [Self.page(nightly: on)], "POST /api/v1/bots/b/dream/configure": [PanelFixture.ok(#"{"botId":"b","enabled":false,"spec":null,"nextDue":null}"#)]])
    let other = store(off)
    await other.refresh()
    #expect(await other.turnOff() == .done)
    #expect(try await off.body("/api/v1/bots/b/dream/configure") == #"{"enabled":false}"#)
  }

  private static func object(_ json: String) -> [String: Any] {
    (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] ?? [:]
  }
}

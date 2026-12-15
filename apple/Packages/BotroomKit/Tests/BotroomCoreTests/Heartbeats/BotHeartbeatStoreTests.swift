import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct BotHeartbeatStoreTests {
  private let heartbeatPath = "GET /api/v1/bots/b/heartbeat"
  private let workspacePath = "GET /api/v1/workspace"

  private func store(_ server: PanelServer, _ desk: PanelDesk = PanelDesk()) -> BotHeartbeatStore {
    BotHeartbeatStore(botId: "b", access: PanelFixture.access(server), isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  private func heartbeat(paused: Bool = false, sibling: Int? = nil, runs: [String] = [], windows: String = "", botWindows: String = "") -> PanelServer.Answer {
    PanelFixture.ok(#"""
    {"heartbeat":{"botId":"b","state":"\#(paused ? "paused" : "active")","intervalMinutes":60,"quietWindows":[\#(windows)],"botQuietWindows":[\#(botWindows)],"agenda":"","agendaRevision":0,"orientationDone":true,
     "consecutiveSilent":0,"consecutiveFailures":0,"pausedByOwner":\#(paused),"siblingChangeId":\#(sibling.map(String.init) ?? "null"),"updated":1794528000000},
     "workspaceQuietHours":{"account":"a","windows":[],"revision":0},
     "recentRuns":[\#(runs.joined(separator: ","))]}
    """#)
  }

  private func run(_ id: String, trigger: String = "manual") -> String {
    #"{"id":"\#(id)","botId":"b","account":"a","dueAt":1794528000000,"trigger":"\#(trigger)","status":"delivered","verdict":"no_change","created":1794528000000}"#
  }

  private func audit(_ rows: [(id: Int, actor: String)]) -> PanelServer.Answer {
    let lines = rows.map { #"{"id":\#($0.id),"setting":"heartbeat:b","actor":"\#($0.actor)","beforeValue":"{\"intervalMinutes\":60}","afterValue":"{\"intervalMinutes\":15}","created":1794528000000}"# }
    return PanelFixture.ok(#"{"bots":[{"id":"b","name":"Planner"}],"viewer":{"owner":true},"settings":{"timezone":"Europe/London"},"preferenceAudit":[\#(lines.joined(separator: ","))]}"#)
  }

  @Test func aStaleRemovalSendsTheDisplayedListAndKeepsTheOtherDevicesLabel() async throws {
    let path = "/api/v1/bots/b/heartbeat/quiet-hours"
    let sleep = #"{"kind":"daily","start":"22:30","end":"07:00","label":"Sleep"}"#
    let renamed = #"{"kind":"daily","start":"22:30","end":"07:00","label":"Rest"}"#
    let message = "Quiet hours changed while you were editing. Reload and try again."
    let server = PanelServer([heartbeatPath: [heartbeat(windows: sleep), heartbeat(windows: renamed)], workspacePath: [audit([])],
                              "POST \(path)": [PanelFixture.refused(message, status: 409)]])
    let subject = store(server)
    await subject.refresh()
    let displayed = try #require(subject.value?.heartbeat.quietWindows)
    await subject.refresh()
    #expect(await subject.setQuietWindows([], replacing: displayed) == .refused(message))
    #expect(subject.problem == message)
    #expect(subject.value?.heartbeat.quietWindows.map(\.label) == ["Rest"])
    let body = try await server.body(path)
    let sent = try JSONDecoder().decode([String: [QuietWindow]].self, from: Data(body.utf8))
    #expect(sent == ["expectedQuietWindows": displayed, "quietWindows": []])
    #expect(await server.posts == [path])
  }

  @Test func aLostQuietWindowReplyPreservesUnknownWindowsAndNeverRepeatsTheAdd() async throws {
    let path = "/api/v1/bots/b/heartbeat/quiet-hours"
    let unknown = #"{"kind":"monthly","day":1,"label":"Odd"}"#
    let sleep = #"{"kind":"daily","start":"22:30","end":"07:00","label":"Sleep"}"#
    let bot = #"{"kind":"daily","start":"19:00","end":"21:00","label":"Family time"}"#
    let server = PanelServer([heartbeatPath: [heartbeat(windows: unknown, botWindows: bot), heartbeat(windows: "\(unknown),\(sleep)", botWindows: bot)],
                              workspacePath: [audit([])], "POST \(path)": [.lost]])
    let subject = store(server)
    await subject.refresh()
    let displayed = try #require(subject.value?.heartbeat.quietWindows)
    #expect(displayed.count == 1 && displayed.first?.kind == .other)
    let added = displayed + [QuietWindow.daily(start: "22:30", end: "07:00", label: "Sleep")]
    #expect(await subject.setQuietWindows(added, replacing: displayed) == .done)
    #expect(subject.value?.heartbeat.quietWindows == added && subject.problem == nil)
    #expect(subject.value?.heartbeat.botQuietWindows?.first?.label == "Family time")
    let body = try await server.body(path)
    let sent = try JSONDecoder().decode([String: [QuietWindow]].self, from: Data(body.utf8))
    #expect(sent == ["expectedQuietWindows": displayed, "quietWindows": added])
    #expect(await server.posts == [path])
  }

  @Test func pauseCheckNowAndUndoReadBackAfterALostReplyAndNeverReplay() async throws {
    let paused = PanelServer([heartbeatPath: [heartbeat(), heartbeat(paused: true)], workspacePath: [audit([])], "POST /api/v1/bots/b/heartbeat/pause": [.lost]])
    let pausing = store(paused)
    await pausing.refresh()
    #expect(await pausing.setPaused(true) == .done)
    #expect(pausing.value?.heartbeat.isPaused == true && pausing.problem == nil)
    let pauseBody = try await paused.body("/api/v1/bots/b/heartbeat/pause")
    #expect(pauseBody == #"{"paused":true}"#)
    #expect(await paused.posts.count == 1)

    let checking = PanelServer([heartbeatPath: [heartbeat(), heartbeat(runs: [run("r1")])], workspacePath: [audit([])], "POST /api/v1/bots/b/heartbeat/run": [.lost]])
    let now = store(checking)
    await now.refresh()
    #expect(await now.runNow() == .done)
    #expect(now.value?.runs.map(\.id) == ["r1"] && now.problem == nil)
    #expect(await checking.posts.count == 1)

    let busy = PanelServer([heartbeatPath: [heartbeat()], workspacePath: [audit([])],
                            "POST /api/v1/bots/b/heartbeat/run": [PanelFixture.ok(#"{"ran":false,"reason":"already_running","heartbeat":{}}"#)]])
    let blocked = store(busy)
    await blocked.refresh()
    #expect(await blocked.runNow() == .refused("A heartbeat check is already running for this bot."))
    #expect(blocked.problem == "A heartbeat check is already running for this bot.")

    let changed = PanelServer([heartbeatPath: [heartbeat(sibling: 9), heartbeat()], workspacePath: [audit([(9, "bot")]), audit([(10, "undo"), (9, "bot")])],
                               "POST /api/v1/preferences/undo": [PanelFixture.ok("{}")]])
    let undoing = store(changed)
    await undoing.refresh()
    #expect(undoing.value?.rhythmChange?.id == 9)
    #expect(await undoing.undoRhythm() == .done)
    let undoBody = try await changed.body("/api/v1/preferences/undo")
    #expect(undoBody == #"{"botId":"b","expectedRevision":9,"id":9}"#)
    #expect(undoing.value?.rhythmChange == nil)

    let newer = PanelServer([heartbeatPath: [heartbeat(sibling: 9)], workspacePath: [audit([(11, "human"), (9, "bot")])]])
    let skipped = store(newer)
    await skipped.refresh()
    #expect(skipped.value?.rhythmChange == nil)
  }

  @Test func refreshDecodesUpcomingWakesAndActiveWatches() async throws {
    let payload = PanelFixture.ok(#"""
    {"heartbeat":{"botId":"b","state":"dormant","intervalMinutes":1440,"morningTime":"08:00","quietWindows":[],"botQuietWindows":[],"agenda":"","agendaRevision":0,"orientationDone":true,
     "consecutiveSilent":0,"consecutiveFailures":0,"pausedByOwner":false,"siblingChangeId":null,"updated":1794528000000},
     "workspaceQuietHours":{"account":"a","windows":[],"revision":0},
     "recentRuns":[],
     "upcomingWakes":[{"id":"w1","title":"Check visa status","status":"waiting","nextActionAt":1794531600000}],
     "activeWatches":[{"id":"aw1","kind":"arrival","label":"Watch embassy email","workItemId":"w1","nextCheckAt":1794529800000}]}
    """#)
    let server = PanelServer([heartbeatPath: [payload], workspacePath: [audit([])]])
    let subject = store(server)
    await subject.refresh()
    #expect(subject.value?.upcomingWakes.map(\.title) == ["Check visa status"])
    #expect(subject.value?.upcomingWakes.first?.status == "waiting")
    #expect(subject.value?.activeWatches.map(\.label) == ["Watch embassy email"])
    #expect(subject.value?.activeWatches.first?.workItemId == "w1")
  }
}

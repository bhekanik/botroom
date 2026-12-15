import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct BotComputerStoreTests {
  private let base = "/api/v1/chats/chat-1/bot-computer"
  private let png = "iVBORw0KGgo="

  private func store(_ server: PanelServer, _ desk: PanelDesk = PanelDesk()) -> BotComputerStore {
    BotComputerStore(botId: "b", access: PanelFixture.access(server), chatId: { _ in desk.chat }, openChat: { _ in desk.opened += 1; desk.chat = "chat-1"; return "chat-1" },
                     isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  private func cloud(_ jobs: [String] = [], computers: String = "", notice: String = "Notice") -> String {
    #"{"enabled":true,"budget":{"usedMs":90000,"limitMs":3600000},"computers":[\#(computers)],"jobs":[\#(jobs.joined(separator: ","))],"notice":"\#(notice)"}"#
  }

  private func job(_ id: String, owner: Bool = true, state: String = "leased", request: String = "r", view: Bool = false, held: Bool = false, needs: Bool = false) -> String {
    #"{"id":"\#(id)","requestId":"\#(request)","owner":\#(owner),"state":"\#(state)","view":\#(view),"heldByYou":\#(held),"needsYou":\#(needs)}"#
  }

  private func computer(_ version: Int?, bot: String = "b", state: String = "paused", line: String? = nil, at: Int = 1) -> String {
    #"{"id":"c\#(at)","role":"primary","state":"\#(state)","botId":"\#(bot)","lastActivity":\#(at),"sandbox":"refused","still":{"version":\#(version.map(String.init) ?? "null"),"line":\#(line.map { "\"\($0)\"" } ?? "null"),"waiting":false}}"#
  }

  private func work(_ id: String, status: String = "running", input: String = #"{"command":"tests","workspaceId":"app"}"#, extra: String = "") -> String {
    #"{"id":"\#(id)","chatId":"chat-1","status":"\#(status)","reason":"","input":\#(input),"created":1794528000000\#(extra)}"#
  }

  private var still: PanelServer.Answer { .reply(HTTPResult(status: 200, headers: ["Content-Type": "image/jpeg"], body: Data([1, 2, 3]))) }
  private var noEvents: PanelServer.Answer { PanelFixture.ok(#"{"events":[]}"#) }
  private var acted: PanelServer.Answer { PanelFixture.ok(#"{"mimeType":"image/png","data":"\#(png)"}"#) }

  @Test func lookingAtTheTabWakesNothing() async throws {
    let picture = cloud(computers: computer(7, line: "reading bbc.co.uk"))
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: picture)], "GET /api/v1/bots/b/computer/still": [still],
                              "GET /api/v1/bots/b/computer/actions": [PanelFixture.ok(#"{"actions":[]}"#)]])
    let computer = store(server)
    let look = Task { await computer.watch() }
    while computer.still == nil { try await Task.sleep(for: .milliseconds(10)) }
    for step in 1...5 { await computer.look(now: .now + .seconds(step * 10)) }
    look.cancel()
    #expect(await server.posts.isEmpty, "Looking posts nothing, so it cannot start, wake or act on a computer.")
    #expect(Set(await server.reads) == ["/api/v1/workspace", "/api/v1/bots/b/computer/still", "/api/v1/bots/b/computer/actions"])
    #expect(await server.reads.filter { $0.hasSuffix("/still") }.count == 1, "One picture is read once.")
    #expect(computer.value?.cloud?.caption(botName: "Planner", hasPicture: true) == "This is what Planner last saw")
    #expect(computer.value?.cloud?.sandboxRefused == false)
  }

  @Test func aNewPictureIsReadAtMostOnceASecondAndAMissingOneIsQuiet() async throws {
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(mine: false, cloud: cloud(computers: computer(7))), PanelFixture.page(mine: false, cloud: cloud(computers: computer(8)))],
                              "GET /api/v1/bots/b/computer/still": [still, .reply(ProfileFixture.error(404, "Nothing yet."))]])
    let computer = store(server)
    let start = ContinuousClock.now
    await computer.refresh()
    await computer.look(now: start)
    await computer.refresh()
    await computer.look(now: start + .milliseconds(400))
    #expect(await server.reads.filter { $0.hasSuffix("/still") }.count == 1)
    await computer.look(now: start + .milliseconds(1100))
    #expect(await server.reads.filter { $0.hasSuffix("/still") }.count == 2)
    #expect(computer.still == Data([1, 2, 3]) && computer.problem == nil)
    #expect(await !server.reads.contains("/api/v1/bots/b/computer/actions"), "Only the owner reads what the bot did.")
  }

  @Test func theNewestPictureOfThisBotIsShownAndItsWordsAreTheWebs() throws {
    let value = try #require(ComputerSnapshot.decode(body(cloud([job("j", owner: false, needs: true)], computers: [computer(nil, line: "a", at: 9), computer(3, line: "typing", at: 5), computer(4, bot: "z", at: 8)].joined(separator: ","))), botId: "b", chatId: "chat-1"))
    #expect(value.cloud?.picture == ComputerPicture(version: 3, line: "typing", waiting: false))
    #expect(value.cloud?.caption(botName: "Planner", hasPicture: true) == "Planner is typing")
    #expect(value.cloud?.budget == "1.5 of 60 minutes used" && value.cloud?.controlled == nil)
    #expect(ComputerSnapshot.decode(body(#"{"enabled":false,"computers":[],"jobs":[],"notice":""}"#), botId: "b", chatId: "chat-1")?.idle == true)
  }

  private func body(_ cloud: String) -> Data {
    guard case .reply(let result) = PanelFixture.page(cloud: cloud) else { return Data() }
    return result.body
  }

  @Test func jobsSayWhatTheWebSays() throws {
    let row = try #require(ComputerJob(["id": "a", "status": "waiting_worker", "reason": "Mac: offline; LinuxBox: missing tool:gh", "input": ["engine": "codex", "workspaceId": "app"]]))
    #expect(row.label == "Codex session" && row.explanation == "Mac is offline" && row.place([]) == "Waiting for a computer · Not placed yet · app")
    #expect(ComputerWords.waiting(status: "waiting_worker", reason: "A: missing tool:gh, engine:claude; B: missing tool:gh") == "Waiting for a computer with the gh tool")
    #expect(ComputerWords.waiting(status: "waiting_resource", reason: "Folder reserved") == "Waiting for another task on this folder to finish")
    #expect(ComputerWords.waiting(status: "waiting_worker", reason: "A: bot not authorized here") == "Waiting for a computer this bot is allowed to use")
    let missing = try #require(ComputerJob(["id": "a", "status": "failed", "reason": "x", "input": [:] as [String: Any], "result": ["code": "no_eligible_computer", "missing": ["auth:codex", "exec:general"]] as [String: Any]]))
    #expect(missing.missingWords == "No computer can do this yet: it needs a signed-in Codex and full access to run any command")
    let failed = try #require(ComputerJob(["id": "a", "status": "failed", "reason": "x", "reasonCode": "worker_offline", "input": ["action": "read"], "result": ["output": "", "error": "Boom", "truncated": true] as [String: Any]]))
    #expect(failed.label == "File read" && failed.output == "Boom" && failed.wasCut && failed.ending?.words() == "The computer was offline")
    let events = try #require(JobEvent.decode(ProfileFixture.ok(#"{"events":[{"id":4,"kind":"tool_start","payload":{"message":"","text":"Reading"}},{"id":5,"kind":"done"}]}"#).body))
    #expect(events.map(\.line) == ["Tool start: Reading", "Done"])
  }

  @Test func stepsSayWhatTheWebSays() throws {
    let rows = #"[{"id":3,"at":1794528000000,"op":"browse.open","host":"bbc.co.uk","url":"https://bbc.co.uk/news?a=1","actor":"bot","decision":"allowed","outcome":"ok"},{"id":2,"at":1794528000000,"op":"browse.secret_fill","target":"School · Password","actor":"bot","decision":"asked","outcome":"ok"},{"id":1,"at":1794528000000,"op":"click","target":"10,20","actor":"person:me","decision":"denied","outcome":"failed"}]"#
    let steps = try #require(ComputerStep.decode(ProfileFixture.ok(#"{"actions":\#(rows)}"#).body))
    #expect(steps.map(\.words) == ["Opened bbc.co.uk", "Filled School into “Password”", "Clicked the screen at 10, 20 (you)"])
    #expect(steps.map(\.detail) == ["/news?a=1", nil, nil] && steps.map(\.ending) == [nil, "Asked first", "Denied"] && steps.map(\.bad) == [false, false, true])
  }

  @Test func aLostStartIsReadBackByItsRequestAndAnotherPressKeepsIt() async throws {
    let path = "\(base)/acquire"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud())], "POST \(path)": [.lost, PanelFixture.ok(#"{"status":"waiting_resource","jobId":"j","reason":"All computers are busy."}"#)]])
    let computer = store(server)
    await computer.refresh()
    #expect(await computer.start() == .refused(PreferenceRequest.unreachable))
    #expect(await server.posts.count == 1)
    #expect(await computer.start() == .done)
    #expect(computer.note == "Computer: All computers are busy.")
    #expect(try await server.body(path, 0) == server.body(path, 1))
  }

  @Test func aStartThatLandedIsFoundAndNotSentAgain() async throws {
    let path = "\(base)/acquire"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud([job("j", state: "acquiring", request: "mine")])), PanelFixture.page(cloud: cloud([job("j", request: "mine")]))], "POST \(path)": [.lost]])
    let computer = store(server)
    await computer.refresh()
    #expect(await computer.start() == .done)
    #expect(try await server.body(path) == #"{"requestId":"mine"}"#)
    #expect(await server.posts.count == 1 && computer.value?.cloud?.leased?.id == "j")
  }

  @Test func yourOwnComputerIsPicturedOnceAndAClickShowsWhatItDid() async throws {
    let path = "\(base)/actions"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud([job("j")]))], "GET /api/v1/bots/b/computer/actions": [PanelFixture.ok(#"{"actions":[]}"#)], "POST \(path)": [acted, PanelFixture.ok(#"{"ok":true}"#), acted]])
    let computer = store(server)
    await computer.refresh()
    await computer.look()
    await computer.look()
    let shown = try #require(Data(base64Encoded: png))
    #expect(await server.posts == [path])
    #expect(computer.shot == .init(jobId: "j", data: shown))
    let mine = try #require(computer.value?.cloud?.leased)
    let middle = try #require(ComputerAct.click(x: 170, y: 127.5, width: 340, height: 255))
    #expect(await computer.click(middle, on: mine) == .done)
    #expect(try await server.body(path, 1) == #"{"action":{"type":"click","x":512,"y":384},"jobId":"j"}"#)
    #expect(try await server.body(path, 2) == #"{"action":{"type":"screenshot"},"jobId":"j"}"#)
    #expect(ComputerAct.click(x: 900, y: -4, width: 340, height: 255) == .click(x: 1023, y: 0) && ComputerAct.keys("ctrl, l,") == ["ctrl", "l"])
  }

  @Test func lostInputIsNeverSentTwiceAndNoInputGoesToAComputerYouDoNotHold() async throws {
    let path = "\(base)/actions"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud([job("j")])), PanelFixture.page(cloud: cloud([job("b", owner: false)]))], "POST \(path)": [.lost]])
    let computer = store(server)
    await computer.refresh()
    let mine = try #require(computer.value?.cloud?.leased)
    #expect(await computer.act(.shell("rm notes.txt"), on: mine).outcome == .refused(BotComputerStore.unconfirmedInput))
    #expect(await server.posts == [path])
    await computer.refresh()
    #expect(await computer.act(.type("hello"), on: mine).outcome == .refused("You don’t have control of this computer now."))
    #expect(await computer.act(.screenshot, on: try #require(computer.value?.cloud?.bots)).outcome == .refused("You don’t have control of this computer now."))
    #expect(await server.posts.count == 1)
  }

  @Test func aCommandShowsItsOutputAndARefusalItsReason() async throws {
    let path = "\(base)/actions"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud([job("j", owner: false, held: true)]))],
                              "POST \(path)": [PanelFixture.ok(#"{"exitCode":0,"output":"","truncatedAtBytes":1}"#), PanelFixture.ok(#"{"ok":false,"op":"x","error":"controller_is_person","reason":"Not run."}"#)]])
    let computer = store(server)
    await computer.refresh()
    let held = try #require(computer.value?.cloud?.held)
    #expect(await computer.act(.shell("true"), on: held).output == "Exited 0")
    #expect(try await server.body(path) == #"{"action":{"command":"true","timeoutMs":30000,"type":"shell"},"jobId":"j"}"#)
    #expect(await computer.act(.press(["enter"]), on: held).outcome == .refused("Not run."))
  }

  @Test func takingOverAndHandingBackAreReadBack() async throws {
    let bots = job("j", owner: false, view: true), held = job("j", owner: false, view: true, held: true)
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud([bots])), PanelFixture.page(cloud: cloud([held])), PanelFixture.page(cloud: cloud([held])), PanelFixture.page(cloud: cloud([bots]))],
                              "POST \(base)/takeover": [.lost], "POST \(base)/handback": [.lost]])
    let computer = store(server)
    await computer.refresh()
    #expect(await computer.takeOver(try #require(computer.value?.cloud?.bots)) == .done)
    #expect(computer.value?.cloud?.controlled?.id == "j")
    #expect(await computer.handBack(try #require(computer.value?.cloud?.held)) == .done)
    #expect(await server.posts == ["\(base)/takeover", "\(base)/handback"])
    #expect(try await server.body("\(base)/takeover") == #"{"jobId":"j"}"#)

    let refused = store(PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud([bots]))], "POST \(base)/takeover": [PanelFixture.refused("Nothing changed.", status: 403)]]))
    await refused.refresh()
    #expect(await refused.takeOver(try #require(refused.value?.cloud?.bots)) == .refused("Nothing changed."))

    let refusedThenLostRead = store(PanelServer([
      PanelFixture.workspace: [PanelFixture.page(cloud: cloud([bots])), .lost],
      "POST \(base)/takeover": [PanelFixture.refused("Botroom could not stop everything.", status: 403)],
    ]))
    await refusedThenLostRead.refresh()
    #expect(await refusedThenLostRead.takeOver(try #require(refusedThenLostRead.value?.cloud?.bots)) == .refused("Botroom could not stop everything."))

    let quick = store(PanelServer([
      PanelFixture.workspace: [PanelFixture.page(cloud: cloud([bots])), PanelFixture.page(cloud: cloud([held])), PanelFixture.page(cloud: cloud([bots]))],
      "POST \(base)/takeover": [PanelFixture.ok(#"{"controller":"person:owner","revision":1}"#)],
      "POST \(base)/handback": [PanelFixture.ok(#"{"controller":"bot","revision":2}"#)],
    ]))
    #expect(await quick.takeOverActiveBot() == .done)
    #expect(quick.value?.cloud?.held?.id == "j")
    #expect(await quick.handBackActiveBot() == .done)
    #expect(quick.value?.cloud?.held == nil)
  }

  @Test func aReleaseAttestsOnlyWhatThePersonTicked() async throws {
    let path = "\(base)/release"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud([job("j")]))], "POST \(path)": [PanelFixture.refused("Not now."), PanelFixture.ok(#"{"computerId":"c","state":"paused","retained":true,"paused":true}"#)]])
    let computer = store(server)
    await computer.refresh()
    let mine = try #require(computer.value?.cloud?.leased)
    #expect(await computer.release(mine, asCleanStart: false) == .refused("Not now."))
    #expect(await computer.release(mine, asCleanStart: true) == .done)
    #expect(try await server.body(path, 0) == #"{"jobId":"j","status":"completed"}"#)
    #expect(try await server.body(path, 1) == #"{"attestation":{"cloneSafe":true,"identityFree":true,"quiescent":true,"sensitive":false},"jobId":"j","status":"completed"}"#)
  }

  @Test func clearingIsTheOwnersAndChecksTheSameOperation() async throws {
    let path = "/api/v1/bots/b/computer/clear"
    let member = PanelServer([PanelFixture.workspace: [PanelFixture.page(mine: false, cloud: cloud())]])
    let theirs = store(member)
    await theirs.refresh()
    #expect(await theirs.clearFilesAndSignIns() == .dropped)
    #expect(await member.posts.isEmpty)

    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud())], "POST \(path)": [.lost, PanelFixture.refused("Try later.")]])
    let computer = store(server)
    await computer.refresh()
    computer.beginClear()
    #expect(await computer.clearFilesAndSignIns() == .refused(PreferenceRequest.unreachable) && computer.clearUnfinished)
    computer.beginClear()
    let operation = try #require(computer.clearOperation)
    #expect(await computer.clearFilesAndSignIns() == .refused("Try later."))
    #expect(try await server.body(path, 0) == server.body(path, 1))
    #expect(try await server.body(path, 0) == #"{"confirmed":true,"operationId":"\#(operation)"}"#)
    #expect(!computer.clearUnfinished, "A refused clear is over, so the next one asks again.")
  }

  @Test func aJobIsSentAsItIsShownAndALostOneIsReadBack() async throws {
    let path = "/api/v1/chats/chat-1/jobs"
    var form = JobForm()
    #expect(!form.complete)
    form.workspaceId = "app"; form.command = "tests"; form.arguments = "[\"--help\"]"; form.workerId = "mac"
    #expect(form.complete)
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(jobs: work("old")), PanelFixture.page(jobs: "\(work("old")),\(work("new"))")], "POST \(path)": [.lost]])
    let computer = store(server)
    await computer.refresh()
    #expect(await computer.submit(form, requestId: "request-1") == .done)
    #expect(try await server.body(path) == #"{"job":{"args":["--help"],"command":"tests","kind":"command","workerId":"mac","workspaceId":"app"},"requestId":"request-1"}"#)

    let unsent = PanelServer([PanelFixture.workspace: [PanelFixture.page(jobs: work("old"))], "POST \(path)": [.lost]])
    let other = store(unsent)
    await other.refresh()
    #expect(await other.submit(form, requestId: "request-2") == .refused(PreferenceRequest.unreachable), "An older job with the same words is not this one.")
    form.arguments = "{}"
    #expect(await other.submit(form, requestId: "request-3") == .refused("Arguments must be a JSON array, for example [\"--help\"]."))
    #expect(await unsent.posts.count == 1)
    form.kind = .claude; form.prompt = "Fix it"; form.workerId = nil
    #expect(try form.body() == .object(["kind": .text("agent"), "engine": .text("claude"), "workspaceId": .text("app"), "prompt": .text("Fix it")]))
  }

  @Test func runningFromTheComposerOpensTheConversationFirst() async throws {
    let desk = PanelDesk()
    desk.chat = nil
    var form = JobForm()
    form.workspaceId = "app"; form.command = "tests"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page()], "POST /api/v1/chats/chat-1/jobs": [PanelFixture.ok(#"{"id":"j","status":"queued"}"#)]])
    let computer = store(server, desk)
    #expect(await computer.submit(form, requestId: "request-1") == .done)
    #expect(desk.opened == 1)
  }

  @Test func cancellingIsReadBackAndACleanStartCannotBe() async throws {
    let path = "/api/v1/jobs/a/cancel", reset = "/api/v1/chats/chat-1/native-sessions/reset"
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(jobs: work("a")), PanelFixture.page(jobs: work("a", status: "cancelled"))], "POST \(path)": [.lost], "POST \(reset)": [.lost, PanelFixture.ok(#"{"reset":true,"notice":"x"}"#)]])
    let computer = store(server)
    await computer.refresh()
    #expect(await computer.cancel(try #require(computer.value?.active.first)) == .done)
    #expect(computer.value?.active.isEmpty == true && computer.value?.recent.count == 1)
    #expect(await computer.startClean(.codex, workspaceId: "  ") == .refused("Enter the workspace ID."))
    #expect(await computer.startClean(.codex, workspaceId: " app ") == .refused(BotComputerStore.unconfirmedReset))
    #expect(computer.notice == nil)
    #expect(await computer.startClean(.claude, workspaceId: "app") == .done)
    #expect(computer.notice == "Next Claude Code session in app will start clean")
    #expect(await server.posts == [path, reset, reset])
    #expect(try await server.body(reset) == #"{"confirmed":true,"engine":"codex","workspaceId":"app"}"#)
  }

  @Test func progressIsReadForRunningJobsOnlyAndContinuesFromTheLastEvent() async throws {
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(mine: false, jobs: "\(work("a")),\(work("done", status: "completed"))")],
                              "GET /api/v1/jobs/a/events": [PanelFixture.ok(#"{"events":[{"id":4,"kind":"status","payload":{"text":"One"}}]}"#), PanelFixture.ok(#"{"events":[{"id":4,"kind":"status"},{"id":5,"kind":"status","payload":{"text":"Two"}}]}"#)]])
    let computer = store(server)
    await computer.refresh()
    let start = ContinuousClock.now
    await computer.look(now: start)
    await computer.look(now: start + .seconds(1))
    await computer.look(now: start + .seconds(2))
    #expect(computer.events["a"]?.map(\.line) == ["Status: One", "Status: Two"] && computer.events["done"] == nil)
    #expect(await server.requests.compactMap { $0.url?.query }.filter { $0.hasPrefix("after") } == ["after=0", "after=4"])
    #expect(await server.posts.isEmpty)
  }

  @Test func signOutForgetsTheScreenAndDropsALateAnswer() async throws {
    let path = "POST \(base)/actions"
    let desk = PanelDesk()
    let server = PanelServer([PanelFixture.workspace: [PanelFixture.page(mine: false, cloud: cloud([job("j")]))], path: [acted]], holding: [path])
    let computer = store(server, desk)
    await computer.refresh()
    let mine = try #require(computer.value?.cloud?.leased)
    async let picture = computer.screenshot(mine)
    await server.waitForHold()
    computer.suspend()
    desk.current = false
    await server.release()
    #expect(await picture == .dropped)
    #expect(computer.shot == nil && computer.still == nil && computer.steps.isEmpty && computer.events.isEmpty && computer.work == nil)

    let ended = PanelDesk()
    let out = store(PanelServer([PanelFixture.workspace: [PanelFixture.page(cloud: cloud([job("j")]))], path: [PanelFixture.signedOut]]), ended)
    await out.refresh()
    #expect(await out.screenshot(try #require(out.value?.cloud?.leased)) == .dropped)
    #expect(ended.ended)
  }
}

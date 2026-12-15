import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ComputersStoreTests {
  private func machine(_ id: String = "linuxbox", access: String = "ask", on: String = #""gog""#, revision: Int = 3, revoked: Bool = false, extra: String = "") -> String {
    #"""
    {"id":"\#(id)","name":"LinuxBox","online":true,"revoked":\#(revoked ? 1 : 0),"access":"\#(access)","capabilities":["workspace:notes","engine:claude","auth:claude","tool:gog"],"botIds":["pa","gone"],"activeJobs":1,
     "inventory":{"platform":"darwin","capabilities":["workspace:notes","engine:claude","tool:gog"]\#(extra)},"tools":{"offered":["gog","gh"],"on":[\#(on)],"revision":\#(revision)}}
    """#
  }

  private func workspace(_ machines: String..., cloud: String = "null") -> HTTPResult {
    SettingsServer.ok(#"{"bots":[{"id":"pa","name":"PA"}],"workers":[\#(machines.joined(separator: ","))],"cloud":\#(cloud)}"#)
  }

  private func make(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = [], signedOut: @escaping @MainActor () -> Void = {}) -> (ComputersStore, SettingsServer) {
    let server = SettingsServer(page: "/api/v1/workspace", pages: pages, posts: posts)
    return (ComputersStore(ServiceFixtures.account(server, signedOut: signedOut)), server)
  }

  @Test func aComputerIsDescribedInTheWebsWords() async throws {
    let host = #"{"id":"h","name":"","online":false,"revoked":0,"access":"off","capabilities":["computer:host"],"botIds":["*"],"activeJobs":0,"inventory":{"platform":"linux","capabilities":["computer:host","egress:proxy"],"containment":{"contained":true,"form":"guarded","proxy":true}},"tools":null}"#
    let (store, _) = make([workspace(machine(revoked: true), machine("k2"), host, cloud: #"{"enabled":true,"persistent":false,"budget":{"limitMs":36000000,"usedMs":90000},"notice":"Opt-in."}"#)])
    await store.page.refresh()
    let value = try #require(store.value)
    #expect(value.machines.map(\.id) == ["k2", "h", "linuxbox"])
    #expect(value.machines[0].platformLine == "macOS · 1 running task" && value.machines[0].readyLine == "Folder “notes” · Claude Code · gog")
    #expect(value.machines[0].botsLine(value.botNames) == "PA" && value.machines[2].readyLine == "No access" && value.machines[2].status == "Revoked")
    #expect(value.machines[1].title == "Unnamed computer" && value.machines[1].botsLine(value.botNames) == "All bots")
    #expect(value.machines[1].boundaryLine == "Internet only. Nothing on your network. Bot computers here can open any public website over HTTPS without asking.")
    #expect(value.machines[0].accessHelp.hasSuffix("Its own setup hasn’t turned this on yet, so nothing runs until it does."))
    #expect(value.agents.map(\.title) == ["Claude Code on LinuxBox"] && value.agents[0].status == "Needs sign-in")
    #expect(value.budget?.usage == "1.5 of 600 minutes used")
    #expect(value.machines[0].tools.map(\.help) == ["Reads your Google Drive, Calendar and Sheets; changes a Sheet only when you approve", "Not found on this computer right now"])
  }

  @Test func anAccessTheAppDoesNotKnowIsNotShownAsOff() async {
    let (store, server) = make([workspace(machine(access: "root"))])
    await store.page.refresh()
    #expect(store.value?.machines[0].access == nil)
    #expect(await server.sent.isEmpty)
  }

  @Test func aLostAccessChangeIsReadBack() async throws {
    let (store, server) = make([workspace(machine()), workspace(machine(access: "full"))], [.lost])
    await store.page.refresh()
    #expect(await store.setAccess(store.value!.machines[0], .full))
    #expect(try await server.body(0) == #"{"access":"full"}"#)
    #expect(await server.sent[0].url?.path == "/api/v1/computers/linuxbox/access")
    #expect(await server.sent.count == 1)
  }

  @Test func anAccessThatMovedSinceItWasOpenedIsNotSent() async {
    let (store, server) = make([workspace(machine()), workspace(machine(access: "off"))])
    await store.page.refresh()
    let opened = store.value!.machines[0]
    await store.page.refresh()
    #expect(await !store.setAccess(opened, .full))
    #expect(await server.sent.isEmpty)
  }

  @Test func aToolSendsTheRevisionItShowedAndCanBeUndone() async throws {
    let (store, server) = make([workspace(machine()), workspace(machine(on: #""gog","gh""#, revision: 9)), workspace(machine(revision: 10))],
                               [.reply(SettingsServer.ok(#"{"changed":true,"id":9,"before":["gog"],"after":["gh","gog"]}"#)), .reply(SettingsServer.ok(#"{"changed":true,"id":10,"before":["gh","gog"],"after":["gog"]}"#))])
    await store.page.refresh()
    #expect(await store.setTool(store.value!.machines[0], "gh", true))
    #expect(try await server.body(0) == #"{"expectedRevision":3,"tools":["gog","gh"]}"#)
    #expect(store.toolNotice?.words == "gh on for bots on LinuxBox")
    #expect(await store.undoTool() && store.toolNotice == nil)
    #expect(try await server.body(1) == #"{"id":9}"#)
    #expect(await server.sent[1].url?.path == "/api/v1/computers/linuxbox/tools/undo")
  }

  @Test func aToolRefusedForAStaleRevisionShowsTheServersWords() async {
    let words = "This computer’s tools changed since you opened them. Look again and retry."
    let (store, server) = make([workspace(machine())], [.reply(SettingsServer.refusal(words, status: 409))])
    await store.page.refresh()
    #expect(await !store.setTool(store.value!.machines[0], "gh", true))
    #expect(store.page.error(for: ComputersStore.Key.tools("linuxbox")) == words && store.toolNotice == nil)
    #expect(await !store.setTool(store.value!.machines[0], "unknown", true))
    #expect(await server.sent.count == 1)
  }

  @Test func revokingIsReadBack() async {
    let (store, server) = make([workspace(machine()), workspace(machine(revoked: true))], [.lost])
    await store.page.refresh()
    #expect(await store.revoke(store.value!.machines[0]))
    #expect(await !store.revoke(store.value!.machines[0]))
    #expect(await server.sent.count == 1)
  }

  @Test func aPlanSendsWhatTheWebSends() {
    var plan = ComputerPlan()
    plan.folders = "projects, notes projects"; plan.tools = "gh"; plan.agents = [.claude, .codex]
    #expect(plan.capabilities == ["workspace:projects", "workspace:notes", "tool:gh", "auth:gh", "engine:codex", "auth:codex", "engine:claude", "auth:claude", "approval:native"])
    plan.hostComputers = true
    #expect(plan.capabilities.last == "computer:host" && plan.steps == [.purpose, .things, .bots, .command])
    plan.tools = "a b/c"
    plan.step = .things
    #expect(plan.invalidWords == "Use letters, numbers, dots, dashes or underscores: b/c" && !plan.canContinue(["pa"]))
    plan.tools = ""; plan.folders = ""; plan.agents = []; plan.access = .off
    #expect(plan.hint([]) == "Choose at least one thing bots may use.")
    plan.custom = "tool:mxr"
    #expect(plan.capabilities == ["tool:mxr"] && plan.canContinue([]))
    plan.step = .bots; plan.allBots = false
    #expect(plan.hint(["pa"]) == "Choose at least one bot." && plan.botIds(["pa"]).isEmpty)
    plan.chosen = ["pa", "gone"]
    #expect(plan.botIds(["pa"]) == ["pa"])
    plan.myThings = false
    #expect(plan.botIds(["pa"]) == ["*"] && plan.sentAccess == .off && plan.steps == [.purpose, .command])
  }

  @Test func theCommandIsMadeOnceAndItsStepsFollow() async throws {
    let now = Date(timeIntervalSince1970: 1_000_000)
    let code = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6"
    let server = EnrollmentServer(code: code, expires: now.addingTimeInterval(600))
    let store = ComputersStore(ServiceFixtures.account(server))
    let enrollment = store.enrollment(ComputerPlan(), bots: ["pa"])
    #expect(enrollment.command == nil)
    await enrollment.make()
    #expect(enrollment.command == "curl -fsSL https://room.example.com/install/computer.sh | sh -s -- \(code)")
    let local = enrollment.localInstallCommand(name: "BK's Mac", folders: ["projects": "/Users/alex/code"])
    #expect(local == #"BOTROOM_NONINTERACTIVE=1 BOTROOM_COMPUTER_NAME='BK'\''s Mac' BOTROOM_FOLDERS='{"projects":"/Users/alex/code"}' curl -fsSL https://room.example.com/install/computer.sh | sh -s -- \#(code)"#)
    #expect(enrollment.localInstallCommand(name: "bad\nname") == nil)
    #expect(ComputerEnrollment.localScriptContents(command: "echo hi").contains("trap 'rm -f \"$SELF\"' EXIT"))
    #expect(enrollment.waitingWords(now) == "Waiting for the computer · code expires in 10:00" && enrollment.isExpired(now.addingTimeInterval(601)))
    #expect(await server.body == #"{"access":"ask","botIds":["*"],"capabilities":[]}"#)
    await enrollment.poll()
    #expect(enrollment.installerStarted && !enrollment.isExpired(now.addingTimeInterval(601)) && enrollment.workerId == "w1")
    #expect(enrollment.steps(online: false).map(\.state) == [.done, .running, .failed, .running, .pending])
    #expect(enrollment.steps(online: true)[3].state == .done && enrollment.steps(online: true)[2].fixCommand == "brew install node")
    enrollment.discard()
    #expect(enrollment.command == nil && !enrollment.hasCode)
    #expect(!ServiceFixtures.held(by: store).contains(code) && !ServiceFixtures.held(by: enrollment).contains(code))
  }

  @Test func aCodeOrServerTheAppCannotCheckIsNotShown() async {
    for (code, origin, access) in [("short", "https://room.example.com", "ask"), ("A1b2C3d4E5f6G7h8 ; rm -rf", "https://room.example.com", "ask"),
                                   ("A1b2C3d4E5f6G7h8I9j0K1l2", "https://room.example.com/$(id)", "ask"), ("A1b2C3d4E5f6G7h8I9j0K1l2", "file:///x", "ask"),
                                   ("A1b2C3d4E5f6G7h8I9j0K1l2", "https://room.example.com", "full")] {
      let server = EnrollmentServer(code: code, expires: .now.addingTimeInterval(600), origin: origin, access: access)
      let enrollment = ComputersStore(ServiceFixtures.account(server)).enrollment(ComputerPlan(), bots: ["pa"])
      await enrollment.make()
      #expect(enrollment.command == nil && enrollment.problem == ComputerEnrollment.refused, "\(code) \(origin) \(access)")
    }
  }

  @Test func theBoundaryCheckReadsTheBoundaries() async throws {
    let server = EnrollmentServer(code: "", expires: .now)
    let store = ComputersStore(ServiceFixtures.account(server))
    let wire = try #require(PairedComputers.decode(workspace(machine()).body)?.machines.first)
    guard case .value(let proof) = await store.checkBoundary(wire, now: Date(timeIntervalSince1970: 1000)) else { Issue.record("No proof."); return }
    #expect(proof.verified == "Verified just now." && proof.lines == [ComputerAccessLevel.boundary, "A command here could not open a direct connection."])
  }

  @Test func signingOutEndsAChange() async {
    var out = false
    let (store, _) = make([workspace(machine())], [.reply(SettingsServer.unauthorized)]) { out = true }
    await store.page.refresh()
    #expect(await !store.revoke(store.value!.machines[0]) && out)
  }
}

private actor EnrollmentServer: HTTPClient {
  let code: String, expires: Date, origin: String, access: String
  private(set) var body = ""

  init(code: String, expires: Date, origin: String = "https://room.example.com", access: String = "ask") { self.code = code; self.expires = expires; self.origin = origin; self.access = access }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    switch (request.httpMethod, request.url?.path) {
    case ("POST", "/api/v1/computers/enrollments"):
      let object = (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data())) ?? [:]
      body = String(decoding: (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data(), as: UTF8.self)
      return SettingsServer.ok(#"{"id":"e1","code":"\#(code)","expires":\#(Int(expires.timeIntervalSince1970 * 1000)),"access":"\#(access)","notice":"Keep it private.","server":"\#(origin)"}"#)
    case (_, "/api/v1/computers/enrollments/e1"):
      return SettingsServer.ok(#"{"id":"e1","expires":1,"workerId":"w1","steps":[{"id":"code","status":"done"},{"id":"helper","status":"running"},{"id":"checks","status":"failed","detail":"No Node.","fix":"Run: brew install node"},{"id":"connect","status":"done"}]}"#)
    case ("POST", "/api/v1/computers/linuxbox/boundary-check"): return SettingsServer.ok(#"{"directSocket":"blocked","checkedAt":999000}"#)
    case (_, "/api/v1/trust/computers"): return SettingsServer.ok(#"{"computers":[{"id":"linuxbox","name":"LinuxBox","online":true,"boundaries":["approval-only"]}]}"#)
    default: return ScriptedTranscripts.missing
    }
  }
}

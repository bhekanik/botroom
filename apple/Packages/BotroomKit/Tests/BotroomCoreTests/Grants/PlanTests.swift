import Foundation
import Testing
@testable import BotroomCore

@Suite struct PlanTests {
  private func plan(_ row: [String: Any]) -> PlanAsk? {
    guard case .plan(let plan) = GrantFixtures.parsed(row).content else { return nil }
    return plan
  }

  @Test func aTaskPlanShowsEachLineItsOriginAndItsLimit() throws {
    let lines: [[String: Any]] = [
      ["sink": "net.read", "hosts": ["airbnb.com"], "origin": "named"],
      ["sink": "net.read", "hosts": ["maps.example.com"], "address": "https://maps.example.com/?q=home", "origin": "outside"],
      ["sink": "net.send", "hosts": ["api.example.com"], "methods": ["POST", "PUT", "PATCH"], "origin": "proposed"],
      ["sink": "net.send", "recipients": ["sam@example.com"], "origin": "token", "token": "Shortcut"],
    ]
    let card = GrantFixtures.parsed(GrantFixtures.task(lines: lines, changes: ["marked": true]))
    guard case .plan(let plan) = card.content else { Issue.record("Expected a plan"); return }
    #expect(plan.title == "This task needs 4 things from you" && plan.eyebrow == "PA has a plan" && card.intent == "Book the trip")
    #expect(plan.lines.map(\.words) == ["Read airbnb.com", "Read maps.example.com", "Send to api.example.com", "Send email to sam@example.com"])
    #expect(plan.lines.map { $0.originWords("PA") } == ["You named it", "Came from a page it read", "PA proposes", "From a message sent with Shortcut"])
    #expect(plan.lines.map(\.limit) == ["Any address there, query included", nil, "POST, PUT, PATCH requests, with their bodies", nil])
    #expect(plan.lines[1].address == "https://maps.example.com/?q=home" && plan.late.hasPrefix("PA has already read outside content."))
    #expect(plan.clause == "read airbnb.com, read maps.example.com, send to api.example.com and send email to sam@example.com")
    #expect(plan.footer == "Each one ends with this task. Anything not listed still asks.")
  }

  @Test func aGoalPlanOffersOnlyTheServersEndsAndLimits() throws {
    let plan = try #require(plan(GrantFixtures.goal()))
    let goal = try #require(plan.goal)
    #expect(plan.title == "Keep working on this while you’re away?" && plan.eyebrow == "PA has a plan for the next few days")
    #expect(goal.doneWords == "Done when three flats are listed." && goal.choice == GoalChoice(endsInDays: 7, spendLimitMicros: 5_000_000))
    #expect(GoalChoice.dayChoices == [7, 10, 14, 30] && GoalChoice.spendChoices.map { GoalPlan.dollars($0, locale: Locale(identifier: "en_GB")) } == ["$2", "$5", "$10", "$20"] && GoalPlan.dollars(2_500_000, locale: Locale(identifier: "en_GB")) == "$2.50")
    #expect(GoalPlan.end(inDays: 7, from: Date(timeIntervalSince1970: 1_700_000_000), zone: .gmt, locale: Locale(identifier: "en_GB")) == "Tue 21 Nov · 7 days")
    let card = GrantFixtures.parsed(GrantFixtures.goal())
    #expect(card.accepts(.goAhead(GoalChoice(endsInDays: 30, spendLimitMicros: 20_000_000)), secret: nil))
    for choice in [nil, GoalChoice(endsInDays: 60, spendLimitMicros: 5_000_000), GoalChoice(endsInDays: 7, spendLimitMicros: 50_000_000)] {
      #expect(!card.accepts(.goAhead(choice), secret: nil))
    }
    #expect(!GrantFixtures.parsed(GrantFixtures.task()).accepts(.goAhead(GoalChoice(endsInDays: 7, spendLimitMicros: 5_000_000)), secret: nil))
  }

  @Test func aPlanTheAppCannotDescribeInFullHandsOff() {
    let lines: [[String: Any]] = [
      ["sink": "net.read", "hosts": ["*.example.com"], "origin": "named"], ["sink": "net.read", "hosts": ["a.example.com"], "origin": "somewhere"], ["sink": "net.pay", "hosts": ["a.example.com"], "origin": "named"],
      ["sink": "net.read", "origin": "named"], ["sink": "net.send", "recipients": ["sam@example.com"], "hosts": ["a.example.com"], "origin": "named"],
      ["sink": "net.send", "hosts": ["a.example.com"], "origin": "named"], ["sink": "net.send", "hosts": ["a.example.com"], "methods": ["DELETE"], "origin": "named"],
      ["sink": "net.read", "hosts": ["a.example.com"], "address": "https://b.example.com/?x=1", "origin": "named"], ["sink": "net.read", "hosts": ["a.example.com"], "address": "http://a.example.com/", "origin": "named"],
      ["sink": "net.read", "hosts": ["a.example.com"], "address": "https://you@a.example.com/", "origin": "named"], ["sink": "net.read", "hosts": ["a.example.com"], "origin": "named", "allowAll": true],
      ["sink": "net.send", "recipients": ["sam@example.com"], "address": "https://a.example.com/", "origin": "named"],
    ]
    var rows = lines.map { GrantFixtures.task(lines: [$0]) }
    rows += lines.map { GrantFixtures.task(lines: [GrantFixtures.line, $0]) }
    rows += [GrantFixtures.task(lines: []), GrantFixtures.task(changes: ["botId": "nobody"]), GrantFixtures.task(changes: ["botId": "dev"]), GrantFixtures.task(changes: ["standing": true]),
             GrantFixtures.task(changes: ["marked": "no"]), GrantFixtures.task(changes: ["granted": true]), GrantFixtures.task(changes: ["capabilityIds": ["cap-1"]]),
             GrantFixtures.goal(days: 365), GrantFixtures.goal(spend: 1_000_000_000), GrantFixtures.goal(live: ["unlimited": true]), GrantFixtures.goal(live: ["workItemId": ""])]
    for row in rows {
      guard case .handOff = GrantFixtures.parsed(row).content else { Issue.record("Expected a hand-off for \(row)"); continue }
    }
  }

  @Test func settledPlansLeaveTheWebsLines() throws {
    func record(_ row: [String: Any]) -> CardRecordLine? { GrantFixtures.parsed(row).record(bot: "PA", zone: .gmt, locale: Locale(identifier: "en_GB")) }
    let let_ = try #require(record(TrustKind.task.row("applied")))
    #expect(let_.text == "You let PA send email to sam@example.com for this task" && let_.undoCapabilityIds == ["cap-1"])
    #expect(record(GrantFixtures.task(status: "denied"))?.text == "You declined the plan: send email to sam@example.com · 22:13")
    #expect(record(GrantFixtures.task(status: "applied", changes: ["granted": true, "capabilityIds": ["cap-1"], "live": false]))?.text.hasPrefix("You took back what PA could do for this task") == true)
    let over = try #require(record(GrantFixtures.task(status: "applied", changes: ["granted": true, "capabilityIds": ["cap-1"], "live": false, "taskEnded": true])))
    #expect(over.text == "You let PA send email to sam@example.com for this task" && !over.hasUndo)
    #expect(record(GrantFixtures.task(status: "expired"))?.text == "Timed out, not run · 22:13")

    func goal(_ live: [String: Any]) -> CardRecordLine? { record(GrantFixtures.goal(status: "applied", live: live, changes: ["granted": true, "capabilityIds": [String]()])) }
    let working = try #require(goal(["state": "working", "endsAt": 1_700_600_000_000.0, "spentMicros": 1]))
    #expect(working.text == "You let PA work on the flat search until Tue 21 Nov, spending up to $5" && working.goalActs == [.stop])
    #expect(goal(["state": "limit", "endsAt": 1_700_600_000_000.0])?.goalActs == [.raise, .stop])
    #expect(goal(["state": "ended", "endReason": "stopped"])?.text == "You stopped PA’s work on the flat search. Nothing it was allowed for this goal still stands.")
    #expect(goal(["state": "ended", "endReason": "expired"])?.text == "PA’s time on the flat search ran out. It carries on when you ask.")
    #expect(goal(["state": "ended", "endReason": "done"])?.text == "PA finished the flat search.")
    #expect(record(GrantFixtures.goal(status: "denied"))?.text.hasPrefix("You declined the plan. PA will only work on this while you’re here.") == true)
  }

  @Test func stopAndOneMoreLimitAreSentOnceAndReadBack() async throws {
    let path = "POST /api/v1/goals/w-1"
    let working = GrantFixtures.goal(status: "applied", live: ["state": "limit"], changes: ["granted": true, "capabilityIds": [String]()])
    let raised = GrantFixtures.goal(spend: 10_000_000, status: "applied", live: ["state": "working"], changes: ["granted": true, "capabilityIds": [String]()])
    let stopped = GrantFixtures.goal(status: "applied", live: ["state": "ended", "endReason": "stopped"], changes: ["granted": true, "capabilityIds": [String]()])
    func act(_ server: ScriptedServer, _ act: GoalAct) async throws -> ApprovalAnswerer.Outcome {
      let card = GrantFixtures.parsed(working)
      guard case .plan(let plan) = card.content, let goal = plan.goal else { throw CancellationError() }
      return await GrantFixtures.answerer(server).act(act, on: goal, card: card, readChatId: "c1", profile: CardFixtures.profile, cookie: "tok")
    }
    let heard = ScriptedServer()
    heard.on(path, ScriptedServer.ok(#"{"workItemId":"w-1","state":"working","spentMicros":5000000,"spendLimitMicros":10000000,"endsAt":1}"#))
    #expect(try await act(heard, .raise) == .settled)
    #expect(heard.json(try #require(heard.requests(path).first))["action"] as? String == "raise" && heard.sent.count == 1)
    for (wanted, now) in [(GoalAct.raise, raised), (.stop, stopped)] {
      let lost = ScriptedServer()
      lost.on(path, .failure(.unreachable))
      lost.on("GET /api/v1/workspace", GrantFixtures.reply([now]))
      #expect(try await act(lost, wanted) == .settled)
      #expect(lost.requests(path).count == 1, "A lost raise is never sent again.")
    }
    let missed = ScriptedServer()
    missed.on(path, ScriptedServer.error(503, "unavailable"))
    missed.on("GET /api/v1/workspace", GrantFixtures.reply([working]))
    #expect(try await act(missed, .raise) == .failed)
    let blind = ScriptedServer()
    blind.on(path, .failure(.unreachable))
    blind.on("GET /api/v1/workspace", .failure(.unreachable))
    #expect(try await act(blind, .stop) == .unknown)
  }
}

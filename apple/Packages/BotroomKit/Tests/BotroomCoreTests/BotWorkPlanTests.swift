import Foundation
import Testing
@testable import BotroomCore

struct BotWorkPlanTests {
  private let start = Date(timeIntervalSince1970: 1_800_000_000)
  private var work: FollowedWork { FollowedWork(botId: "b1", botName: "Butler", chatId: "c1", startedAt: start) }

  private func bot(_ id: String = "b1", _ state: String, label: String? = nil, chat: String? = "c1", since: Date? = nil) -> RosterBot {
    RosterBot(id: id, name: id == "b1" ? "Butler" : "Chef", activity: BotActivity(state: state, label: label, since: since, chatId: chat))
  }

  private func next(_ following: FollowedWork?, _ bots: [RosterBot]) -> BotWorkPlan {
    BotWorkPlan.next(following: following, bots: bots, chatIds: [:], now: start)
  }

  @Test func aBusyBotIsFollowed() {
    #expect(next(nil, [bot("b1", "thinking", label: "Thinking…", since: start)]) == BotWorkPlan(following: work, statusText: "Thinking…"))
  }

  @Test func aLaterStepKeepsTheFirstStartTime() {
    let later = bot("b1", "working", label: " ", since: start.addingTimeInterval(90))
    #expect(next(work, [later]) == BotWorkPlan(following: work, statusText: "Working on your request"))
  }

  @Test func waitingForAComputerIsNotFinished() {
    #expect(next(work, [bot("b1", "waiting", label: "Waiting for a computer")]).ending == nil)
    #expect(next(nil, [bot("b1", "waiting")]).following == nil)
  }

  @Test func theEndingSaysWhatHappened() {
    #expect(next(work, [bot("b1", "idle", chat: nil)]) == BotWorkPlan(ending: .done))
    #expect(next(work, [bot("b1", "failed")]) == BotWorkPlan(ending: .failed))
    #expect(next(work, [bot("b1", "needs-you", label: "Needs your approval")]) == BotWorkPlan(ending: .needsYou("Needs your approval")))
    #expect(next(work, [bot("b2", "idle")]) == BotWorkPlan(ending: .done))
  }

  @Test func aFollowedBotIsNotDroppedForAnotherBusyBot() {
    #expect(next(work, [bot("b2", "working", chat: "c2"), bot("b1", "writing", label: "Writing a reply…")]).following == work)
    let plan = next(work, [bot("b2", "working", chat: "c2"), bot("b1", "idle")])
    #expect(plan.ending == .done)
    #expect(plan.following?.botId == "b2")
  }

  @Test func aRosterThatHasNotLoadedEndsNothing() {
    #expect(next(work, []) == BotWorkPlan(following: work))
  }
}

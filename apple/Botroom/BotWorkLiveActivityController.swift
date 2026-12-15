import BotroomCore
import Foundation
#if canImport(ActivityKit) && os(iOS)
import ActivityKit

@MainActor
final class BotWorkLiveActivityController {
  private var activeBotId: String?
  private var activeChatId: String?
  private var activityID: String?
  private var lastState: BotWorkActivityAttributes.ContentState?

  func sync(bots: [RosterBot], chatIds: [String: String]) {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let busyStates: Set<String> = ["thinking", "working", "writing"]
    if let busy = bots.first(where: { bot in
      guard let state = bot.activity?.state else { return false }
      return busyStates.contains(state)
    }) {
      let chatId = busy.activity?.chatId ?? chatIds[busy.id] ?? ""
      guard !chatId.isEmpty else { return }
      let status = busy.activity?.label?.trimmingCharacters(in: .whitespacesAndNewlines)
      let statusText = (status?.isEmpty == false ? status : nil) ?? "Working on your request"
      let startedAt = busy.activity?.since ?? Date()
      let nextState = BotWorkActivityAttributes.ContentState(
        phase: .working,
        statusText: statusText,
        startedAt: startedAt
      )
      if activeBotId == busy.id, activeChatId == chatId, let id = activityID {
        guard lastState != nextState else { return }
        lastState = nextState
        Task { await Self.updateActivity(id: id, state: nextState, staleDate: Date().addingTimeInterval(300)) }
      } else {
        if let old = activityID {
          Task { await Self.endActivity(id: old, finalState: nil, policy: .immediate) }
        }
        let attributes = BotWorkActivityAttributes(botId: busy.id, botName: busy.name, chatId: chatId)
        let content = ActivityContent(state: nextState, staleDate: Date().addingTimeInterval(300))
        if let created = try? Activity.request(attributes: attributes, content: content, pushType: nil) {
          activeBotId = busy.id
          activeChatId = chatId
          activityID = created.id
          lastState = nextState
        }
      }
      return
    }

    guard let currentBotId = activeBotId, let id = activityID else { return }
    let bot = bots.first(where: { $0.id == currentBotId })
    let finalPhase: BotWorkActivityAttributes.ContentState.Phase
    let finalText: String
    if bot?.needsYou == true {
      finalPhase = .needsYou
      finalText = bot?.activity?.label ?? "Needs your input"
    } else if bot?.activity?.state == "failed" {
      finalPhase = .failed
      finalText = "Task did not finish"
    } else {
      finalPhase = .done
      finalText = "Reply ready"
    }
    let finalState = BotWorkActivityAttributes.ContentState(
      phase: finalPhase,
      statusText: finalText,
      startedAt: lastState?.startedAt ?? Date()
    )
    activeBotId = nil
    activeChatId = nil
    activityID = nil
    lastState = nil
    Task {
      await Self.endActivity(
        id: id,
        finalState: finalState,
        policy: .after(Date().addingTimeInterval(finalPhase == .needsYou ? 120 : 15))
      )
    }
  }

  @concurrent
  private static func updateActivity(
    id: String,
    state: BotWorkActivityAttributes.ContentState,
    staleDate: Date?
  ) async {
    let content = ActivityContent(state: state, staleDate: staleDate)
    for existing in Activity<BotWorkActivityAttributes>.activities where existing.id == id {
      await existing.update(content)
    }
  }

  @concurrent
  private static func endActivity(
    id: String,
    finalState: BotWorkActivityAttributes.ContentState?,
    policy: ActivityUIDismissalPolicy
  ) async {
    let content = finalState.map { ActivityContent(state: $0, staleDate: nil) }
    for existing in Activity<BotWorkActivityAttributes>.activities where existing.id == id {
      await existing.end(content, dismissalPolicy: policy)
    }
  }
}
#endif

import BotroomCore
import Foundation
#if canImport(ActivityKit) && os(iOS)
import ActivityKit

@MainActor
final class BotWorkLiveActivityController {
  private var following: FollowedWork?
  private var activityID: String?
  private var lastState: BotWorkActivityAttributes.ContentState?
  private var watcher: Task<Void, Never>?

  var onToken: (@MainActor (_ activityID: String, _ token: String, _ work: FollowedWork) async -> Void)?
  var onEnd: (@MainActor (_ activityID: String) async -> Void)?

  func sync(bots: [RosterBot], chatIds: [String: String]) {
    adoptRunningActivity()
    let plan = BotWorkPlan.next(following: following, bots: bots, chatIds: chatIds)
    if let ending = plan.ending { finish(ending) }
    guard let work = plan.following, let statusText = plan.statusText else { return }
    let state = BotWorkActivityAttributes.ContentState(phase: .working, statusText: statusText, startedAt: work.startedAt)
    if let id = activityID {
      guard lastState != state else { return }
      lastState = state
      Task { await Self.updateActivity(id: id, state: state, staleDate: Self.staleDate) }
    } else {
      start(work, state: state)
    }
  }

  func endAll() {
    clear()
    for activity in Activity<BotWorkActivityAttributes>.activities {
      let id = activity.id
      Task { await Self.endActivity(id: id, finalState: nil, policy: .immediate) }
    }
  }

  private static var staleDate: Date { Date().addingTimeInterval(15 * 60) }

  private func start(_ work: FollowedWork, state: BotWorkActivityAttributes.ContentState) {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let attributes = BotWorkActivityAttributes(botId: work.botId, botName: work.botName, chatId: work.chatId)
    let content = ActivityContent(state: state, staleDate: Self.staleDate)
    guard let created = try? Activity.request(attributes: attributes, content: content, pushType: .token) else { return }
    follow(created, work: work, state: state)
  }

  private func adoptRunningActivity() {
    guard activityID == nil else { return }
    for activity in Activity<BotWorkActivityAttributes>.activities
    where activity.activityState == .active || activity.activityState == .stale {
      if activityID == nil {
        let attributes = activity.attributes
        let state = activity.content.state
        follow(activity, work: FollowedWork(botId: attributes.botId, botName: attributes.botName, chatId: attributes.chatId,
                                            startedAt: state.startedAt), state: state)
      } else {
        let id = activity.id
        Task { await Self.endActivity(id: id, finalState: nil, policy: .immediate) }
      }
    }
  }

  private func follow(_ activity: Activity<BotWorkActivityAttributes>, work: FollowedWork, state: BotWorkActivityAttributes.ContentState) {
    let id = activity.id
    following = work
    activityID = id
    lastState = state
    watcher?.cancel()
    let onToken = onToken
    watcher = Task { [weak self] in
      await withTaskGroup(of: Void.self) { group in
        group.addTask {
          await Self.watchToken(id: id) { token in await onToken?(id, token, work) }
        }
        group.addTask { [weak self] in
          if await Self.waitForEnd(id: id) { await self?.endedElsewhere(id) }
        }
      }
    }
  }

  private func endedElsewhere(_ id: String) {
    guard activityID == id, !Task.isCancelled else { return }
    clear()
  }

  private func finish(_ ending: BotWorkPlan.Ending) {
    guard let id = activityID else { return clear() }
    let phase: BotWorkActivityAttributes.ContentState.Phase
    let text: String
    let visible: TimeInterval
    switch ending {
    case .needsYou(let label): (phase, text, visible) = (.needsYou, label, 120)
    case .failed: (phase, text, visible) = (.failed, "Task did not finish", 120)
    case .done: (phase, text, visible) = (.done, "Reply ready", 15)
    }
    let state = BotWorkActivityAttributes.ContentState(phase: phase, statusText: text, startedAt: lastState?.startedAt ?? Date())
    clear()
    Task {
      await Self.endActivity(id: id, finalState: state, policy: .after(Date().addingTimeInterval(visible)))
      await onEnd?(id)
    }
  }

  private func clear() {
    watcher?.cancel()
    watcher = nil
    following = nil
    activityID = nil
    lastState = nil
  }

  @concurrent
  private static func watchToken(id: String, _ receive: @Sendable (String) async -> Void) async {
    guard let activity = Activity<BotWorkActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
    var registered = activity.pushToken
    if let registered { await receive(PushRegistrar.hex(registered)) }
    for await token in activity.pushTokenUpdates where token != registered {
      registered = token
      await receive(PushRegistrar.hex(token))
    }
  }

  @concurrent
  private static func waitForEnd(id: String) async -> Bool {
    guard let activity = Activity<BotWorkActivityAttributes>.activities.first(where: { $0.id == id }) else { return false }
    for await state in activity.activityStateUpdates where state == .ended { return true }
    return false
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

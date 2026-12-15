import BotroomFeatures
import Foundation
#if canImport(ActivityKit) && os(iOS)
import ActivityKit

@MainActor
final class CallLiveActivityController {
  private var activityID: String?

  func update(botName: String, triggerLabel: String?, phase: LiveCallActivityPhase, startedAt: Date?) {
    if phase == .ended {
      endAll()
      return
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let mappedPhase: CallActivityAttributes.ContentState.Phase = switch phase {
    case .connecting: .connecting
    case .live: .live
    case .muted: .muted
    case .ended: .live
    }
    let state = CallActivityAttributes.ContentState(
      phase: mappedPhase,
      startedAt: startedAt ?? Date(),
      triggerLabel: triggerLabel
    )
    if let id = activityID {
      Task { await Self.updateActivity(id: id, state: state) }
    } else {
      let attributes = CallActivityAttributes(botName: botName.isEmpty ? "Botroom" : botName)
      let content = ActivityContent(state: state, staleDate: nil)
      activityID = try? Activity.request(attributes: attributes, content: content, pushType: nil).id
    }
  }

  private func endAll() {
    activityID = nil
    Task { await Self.endAllActivities() }
  }

  @concurrent
  private static func updateActivity(id: String, state: CallActivityAttributes.ContentState) async {
    let content = ActivityContent(state: state, staleDate: nil)
    for existing in Activity<CallActivityAttributes>.activities where existing.id == id {
      await existing.update(content)
    }
  }

  @concurrent
  private static func endAllActivities() async {
    for existing in Activity<CallActivityAttributes>.activities {
      await existing.end(nil, dismissalPolicy: .immediate)
    }
  }
}

@MainActor
final class RecordingLiveActivityController {
  private var activityID: String?

  func update(botName: String?, startedAt: Date?) {
    guard let botName, let startedAt else {
      activityID = nil
      Task { await Self.endAllActivities() }
      return
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let state = RecordingActivityAttributes.ContentState(startedAt: startedAt, botName: botName)
    let content = ActivityContent(state: state, staleDate: nil)
    if let currentID = activityID {
      Task { await Self.updateActivity(id: currentID, content: content) }
    } else {
      let attributes = RecordingActivityAttributes()
      activityID = (try? Activity.request(attributes: attributes, content: content, pushType: nil))?.id
    }
  }

  @concurrent
  private static func updateActivity(id: String, content: ActivityContent<RecordingActivityAttributes.ContentState>) async {
    guard let active = Activity<RecordingActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
    await active.update(content)
  }

  @concurrent
  private static func endAllActivities() async {
    for existing in Activity<RecordingActivityAttributes>.activities {
      await existing.end(nil, dismissalPolicy: .immediate)
    }
  }
}
#endif

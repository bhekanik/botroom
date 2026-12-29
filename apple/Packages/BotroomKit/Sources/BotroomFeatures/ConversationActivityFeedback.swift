import BotroomCore
import BotroomDesign
import SwiftUI

struct ConversationActivityFeedback: ViewModifier {
  let bot: RosterBot
  let live: Bool
  let epoch: Int
  @Environment(\.scenePhase) private var scenePhase
  @State private var feedback = ConversationFeedback()

  func body(content: Content) -> some View {
    content
      .onAppear { feedback.reset(bot: bot) }
      .onChange(of: live) { _, _ in feedback.reset(bot: bot) }
      .onChange(of: scenePhase) { _, _ in feedback.reset(bot: bot) }
      .onChange(of: FeedbackKey(bot: bot, epoch: epoch)) { old, key in
        let bot = key.bot
        guard key.epoch == old.epoch else { feedback.reset(bot: bot); return }
        let change = feedback.update(bot: bot, live: live, active: scenePhase == .active)
        if let state = change.announceState {
          AccessibilityNotification.Announcement(Copy.activityAnnouncement(bot.name, Copy.activityState(state))).post()
        }
        if let cue = change.cue { Haptics.play(cue) }
      }
  }
  private struct FeedbackKey: Equatable { let bot: RosterBot; let epoch: Int }
}

extension ConversationFeedback.Change {
  var cue: Haptics.Kind? {
    if decision { return .decisionArrived }
    return done ? .arrival : nil
  }
}

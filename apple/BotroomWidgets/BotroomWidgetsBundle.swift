import SwiftUI
import WidgetKit

@main
struct BotroomWidgetsBundle: WidgetBundle {
  var body: some Widget {
    NeedsYouWidget()
    PinnedBotsWidget()
    #if os(iOS)
    CallLiveActivity()
    RecordingLiveActivity()
    BotWorkLiveActivity()
    TalkToBotroomControl()
    CallBotroomControl()
    RecordMeetingControl()
    #endif
  }
}

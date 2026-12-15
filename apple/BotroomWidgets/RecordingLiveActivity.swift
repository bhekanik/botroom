#if os(iOS)
import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

struct RecordingLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
      HStack(spacing: 12) {
        ZStack {
          Circle().fill(Color.red.opacity(0.22))
          Image(systemName: "waveform")
            .font(.headline)
            .foregroundStyle(Color.red)
        }
        .frame(width: 40, height: 40)
        .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text("Notes for \(context.state.botName)")
            .font(.headline)
            .foregroundStyle(.white)
            .lineLimit(1)
          Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
            .font(.caption.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(.white.opacity(0.8))
        }
        Spacer(minLength: 8)
        Button(intent: StopMeetingRecordingIntent()) {
          Label("Stop", systemImage: "stop.fill")
            .font(.caption.weight(.semibold))
        }
        .buttonStyle(.borderedProminent)
        .tint(.red)
        .accessibilityLabel("Stop meeting recording")
      }
      .padding(14)
      .activityBackgroundTint(Color(red: 0.1, green: 0.08, blue: 0.09).opacity(0.92))
      .activitySystemActionForegroundColor(.white)
      .widgetURL(URL(string: "botroom://meeting"))
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Image(systemName: "waveform")
            .font(.headline)
            .foregroundStyle(Color.red)
            .padding(.leading, 4)
            .accessibilityHidden(true)
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            Text("Recording meeting")
              .font(.headline)
              .foregroundStyle(.white)
            Text("Sending to \(context.state.botName)")
              .font(.caption)
              .foregroundStyle(.white.opacity(0.72))
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        DynamicIslandExpandedRegion(.trailing) {
          Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
            .font(.subheadline.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(.white)
            .padding(.trailing, 4)
        }
        DynamicIslandExpandedRegion(.bottom) {
          Button(intent: StopMeetingRecordingIntent()) {
            Label("Stop & Save", systemImage: "stop.fill")
              .font(.caption.weight(.semibold))
              .frame(maxWidth: .infinity)
          }
          .buttonStyle(.borderedProminent)
          .tint(.red)
          .padding(.top, 4)
        }
      } compactLeading: {
        Circle()
          .fill(Color.red)
          .frame(width: 10, height: 10)
          .accessibilityLabel("Recording meeting")
      } compactTrailing: {
        Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
          .font(.caption2.weight(.semibold))
          .monospacedDigit()
          .frame(maxWidth: 44)
          .foregroundStyle(.white)
      } minimal: {
        Circle()
          .fill(Color.red)
          .frame(width: 10, height: 10)
      }
      .widgetURL(URL(string: "botroom://meeting"))
      .keylineTint(.red)
    }
  }
}
#endif

#if os(iOS)
import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

struct CallLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: CallActivityAttributes.self) { context in
      CallLockScreenBanner(botName: context.attributes.botName, state: context.state)
        .activityBackgroundTint(Color(red: 0.08, green: 0.09, blue: 0.12).opacity(0.9))
        .activitySystemActionForegroundColor(.white)
        .widgetURL(URL(string: "botroom://call"))
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Image(systemName: context.state.phase == .muted ? "mic.slash.fill" : "phone.fill")
            .font(.headline)
            .foregroundStyle(context.state.phase == .muted ? Color.orange : Color.green)
            .padding(.leading, 4)
            .accessibilityHidden(true)
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            Text(context.attributes.botName)
              .font(.headline)
              .foregroundStyle(.white)
              .lineLimit(1)
            Text(statusSubtitle(context.state))
              .font(.caption)
              .foregroundStyle(.white.opacity(0.72))
              .lineLimit(1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        DynamicIslandExpandedRegion(.trailing) {
          if context.state.phase != .connecting {
            Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
              .font(.subheadline.weight(.semibold))
              .monospacedDigit()
              .foregroundStyle(.white)
              .padding(.trailing, 4)
          }
        }
        DynamicIslandExpandedRegion(.bottom) {
          HStack(spacing: 10) {
            Button(intent: ToggleCallMuteIntent()) {
              Label(
                context.state.phase == .muted ? "Unmute" : "Mute",
                systemImage: context.state.phase == .muted ? "mic.fill" : "mic.slash.fill"
              )
              .font(.caption.weight(.semibold))
              .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .tint(.white)

            Button(intent: EndActiveCallIntent()) {
              Label("End", systemImage: "phone.down.fill")
                .font(.caption.weight(.semibold))
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.red)
          }
          .padding(.top, 4)
        }
      } compactLeading: {
        Image(systemName: context.state.phase == .muted ? "mic.slash.fill" : "phone.fill")
          .font(.caption.weight(.semibold))
          .foregroundStyle(context.state.phase == .muted ? Color.orange : Color.green)
          .accessibilityLabel(context.state.phase == .muted ? "Muted call" : "Live call")
      } compactTrailing: {
        if context.state.phase == .connecting {
          Text("…")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.white.opacity(0.8))
        } else {
          Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
            .font(.caption2.weight(.semibold))
            .monospacedDigit()
            .frame(maxWidth: 44)
            .foregroundStyle(.white)
        }
      } minimal: {
        Image(systemName: context.state.phase == .muted ? "mic.slash.fill" : "phone.fill")
          .font(.caption.weight(.semibold))
          .foregroundStyle(context.state.phase == .muted ? Color.orange : Color.green)
      }
      .widgetURL(URL(string: "botroom://call"))
      .keylineTint(context.state.phase == .muted ? Color.orange : Color.green)
    }
  }
}

private func statusSubtitle(_ state: CallActivityAttributes.ContentState) -> String {
  switch state.phase {
  case .connecting:
    return state.triggerLabel ?? "Connecting…"
  case .muted:
    return "Muted · tap to return"
  case .live:
    return state.triggerLabel ?? "Live call"
  }
}

private struct CallLockScreenBanner: View {
  let botName: String
  let state: CallActivityAttributes.ContentState

  var body: some View {
    HStack(spacing: 12) {
      ZStack {
        Circle()
          .fill(state.phase == .muted ? Color.orange.opacity(0.22) : Color.green.opacity(0.22))
        Image(systemName: state.phase == .muted ? "mic.slash.fill" : "phone.fill")
          .font(.headline)
          .foregroundStyle(state.phase == .muted ? Color.orange : Color.green)
      }
      .frame(width: 40, height: 40)
      .accessibilityHidden(true)

      VStack(alignment: .leading, spacing: 2) {
        Text(botName)
          .font(.headline)
          .foregroundStyle(.white)
          .lineLimit(1)
        HStack(spacing: 6) {
          Text(statusSubtitle(state))
            .font(.caption)
            .foregroundStyle(.white.opacity(0.75))
            .lineLimit(1)
          if state.phase != .connecting {
            Text(timerInterval: state.startedAt...Date.distantFuture, countsDown: false)
              .font(.caption.weight(.semibold))
              .monospacedDigit()
              .foregroundStyle(.white)
          }
        }
      }

      Spacer(minLength: 4)

      HStack(spacing: 8) {
        Button(intent: ToggleCallMuteIntent()) {
          Image(systemName: state.phase == .muted ? "mic.fill" : "mic.slash.fill")
            .font(.subheadline.weight(.semibold))
            .frame(width: 34, height: 34)
        }
        .buttonStyle(.bordered)
        .tint(.white)
        .accessibilityLabel(state.phase == .muted ? "Unmute call" : "Mute call")

        Button(intent: EndActiveCallIntent()) {
          Image(systemName: "phone.down.fill")
            .font(.subheadline.weight(.semibold))
            .frame(width: 34, height: 34)
        }
        .buttonStyle(.borderedProminent)
        .tint(.red)
        .accessibilityLabel("End call")
      }
    }
    .padding(14)
  }
}
#endif

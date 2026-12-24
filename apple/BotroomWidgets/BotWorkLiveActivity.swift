#if os(iOS)
import ActivityKit
import SwiftUI
import WidgetKit

struct BotWorkLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: BotWorkActivityAttributes.self) { context in
      HStack(spacing: 12) {
        ZStack {
          Circle().fill(tint(for: context.state.phase).opacity(0.22))
          Image(systemName: symbol(for: context.state.phase))
            .font(.system(size: 18, weight: .semibold))
            .foregroundStyle(tint(for: context.state.phase))
        }
        .frame(width: 44, height: 44)
        VStack(alignment: .leading, spacing: 2) {
          Text(header(for: context.state.phase))
            .font(.caption2.weight(.semibold))
            .tracking(0.8)
            .foregroundStyle(.white.opacity(0.62))
          Text(context.attributes.botName)
            .font(.headline)
            .foregroundStyle(.white)
            .lineLimit(1)
          Text(statusText(for: context))
            .font(.subheadline)
            .foregroundStyle(.white.opacity(0.82))
            .lineLimit(2)
        }
        Spacer(minLength: 8)
        if context.state.phase == .working, !context.isStale {
          Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
            .font(.subheadline.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(.white)
        }
      }
      .padding(16)
      .activityBackgroundTint(Color(red: 0.08, green: 0.09, blue: 0.11).opacity(0.94))
      .activitySystemActionForegroundColor(.white)
      .widgetURL(deepLink(for: context.attributes))
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Image(systemName: symbol(for: context.state.phase))
            .font(.system(size: 18, weight: .semibold))
            .foregroundStyle(tint(for: context.state.phase))
            .padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            Text(context.attributes.botName)
              .font(.headline)
              .foregroundStyle(.white)
              .lineLimit(1)
            Text(statusText(for: context))
              .font(.caption)
              .foregroundStyle(.white.opacity(0.76))
              .lineLimit(2)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        DynamicIslandExpandedRegion(.trailing) {
          if context.state.phase == .working, !context.isStale {
            Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
              .font(.subheadline.weight(.semibold))
              .monospacedDigit()
              .foregroundStyle(.white)
              .padding(.trailing, 4)
          }
        }
      } compactLeading: {
        Image(systemName: symbol(for: context.state.phase))
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(tint(for: context.state.phase))
      } compactTrailing: {
        if context.state.phase == .working, !context.isStale {
          Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
            .font(.caption2.weight(.semibold))
            .monospacedDigit()
            .frame(maxWidth: 44)
            .foregroundStyle(.white)
        } else {
          Text(shortLabel(for: context.state.phase))
            .font(.caption2.weight(.semibold))
            .foregroundStyle(tint(for: context.state.phase))
        }
      } minimal: {
        Image(systemName: symbol(for: context.state.phase))
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(tint(for: context.state.phase))
      }
      .widgetURL(deepLink(for: context.attributes))
      .keylineTint(tint(for: context.state.phase))
    }
  }

  private func statusText(for context: ActivityViewContext<BotWorkActivityAttributes>) -> String {
    context.isStale && context.state.phase == .working ? "Not updated for a while" : context.state.statusText
  }

  private func deepLink(for attributes: BotWorkActivityAttributes) -> URL? {
    let bot = attributes.botId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? attributes.botId
    let chat = attributes.chatId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? attributes.chatId
    return URL(string: "botroom://chat/\(bot)/\(chat)")
  }

  private func symbol(for phase: BotWorkActivityAttributes.ContentState.Phase) -> String {
    switch phase {
    case .working: "gearshape.2.fill"
    case .needsYou: "hand.raised.fill"
    case .done: "checkmark.circle.fill"
    case .failed: "exclamationmark.triangle.fill"
    }
  }

  private func tint(for phase: BotWorkActivityAttributes.ContentState.Phase) -> Color {
    switch phase {
    case .working: .blue
    case .needsYou: .orange
    case .done: .green
    case .failed: .red
    }
  }

  private func header(for phase: BotWorkActivityAttributes.ContentState.Phase) -> String {
    switch phase {
    case .working: "WORKING"
    case .needsYou: "NEEDS YOU"
    case .done: "FINISHED"
    case .failed: "DID NOT FINISH"
    }
  }

  private func shortLabel(for phase: BotWorkActivityAttributes.ContentState.Phase) -> String {
    switch phase {
    case .working: "Busy"
    case .needsYou: "Ask"
    case .done: "Done"
    case .failed: "Stop"
    }
  }
}
#endif

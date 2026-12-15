import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct StatusLine: View {
  let bot: RosterBot
  let chatId: String
  let live: Bool
  var onReview: ((String?) -> Void)? = nil
  var onOpenRequests: (() -> Void)? = nil
  @ReducedMotion private var reduceMotion

  static let height: CGFloat = 48
  static let performing: Set<String> = ["thinking", "writing", "working", "helping"]

  var body: some View {
    ZStack(alignment: .leading) {
      if let activity, let label = displayLabel(for: activity) {
        let performing = Self.performing.contains(activity.state)
        let interactive = activity.state == "needs-you" && (onReview != nil || onOpenRequests != nil)
        let row = HStack(spacing: 12) {
          StatusLineFace(bot: bot, activity: activity, words: label, performing: performing && !reduceMotion, live: live)
          if activity.state == "needs-you" {
            Text(label)
              .font(Typography.body.weight(.medium))
              .foregroundStyle(Palette.muted)
              .lineLimit(nil)
              .fixedSize(horizontal: false, vertical: true)
              .frame(maxWidth: .infinity, alignment: .leading)
          } else {
            TimelineView(.periodic(from: .now, by: 1)) { context in
              HStack(spacing: 0) {
                ZStack(alignment: .leading) {
                  LightBandText(text: label, running: performing && live && !reduceMotion)
                    .id(label)
                    .transition(.opacity)
                }
                .animation(.easeInOut(duration: reduceMotion ? 0.08 : 0.16), value: label)
                if let elapsed = Self.elapsed(state: activity.state, since: activity.since, now: context.date, reduceMotion: reduceMotion) {
                  Text(" · \(elapsed)")
                    .font(Typography.caption)
                    .monospacedDigit()
                    .foregroundStyle(Palette.muted)
                }
              }
              .lineLimit(1)
              .truncationMode(.tail)
            }
            Spacer(minLength: 0)
          }
          if interactive {
            statusActions(for: activity)
          }
        }
        if interactive {
          row.accessibilityIdentifier("conversation.status")
        } else {
          row
            .accessibilityElement(children: .combine)
            .accessibilityLabel(Text("\(bot.name), \(label)"))
            .accessibilityIdentifier("conversation.status")
        }
      }
    }
    .frame(minHeight: Self.height)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder private func statusActions(for activity: BotActivity) -> some View {
    HStack(spacing: 8) {
      if let onReview {
        let title = activity.target?.hasPrefix("constraint-") == true ? "Review rule" : "Review"
        Button(title) {
          Haptics.play(.tap)
          onReview(activity.target)
        }
        .font(Typography.caption.weight(.medium))
        .foregroundStyle(Palette.info)
        .buttonStyle(.plain)
        .fixedSize(horizontal: true, vertical: false)
        .layoutPriority(1)
        .accessibilityIdentifier("conversation.status.review")
      }
      if let count = activity.needsYouCount, count > 1, let onOpenRequests {
        Button("\(count) waiting") {
          Haptics.play(.tap)
          onOpenRequests()
        }
        .font(Typography.caption)
        .foregroundStyle(Palette.muted)
        .buttonStyle(.plain)
        .fixedSize(horizontal: true, vertical: false)
        .layoutPriority(1)
        .accessibilityIdentifier("conversation.status.waiting")
      }
    }
  }

  private func displayLabel(for activity: BotActivity) -> String? {
    let summary = activity.summary?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if activity.state == "needs-you", !summary.isEmpty {
      if activity.target?.hasPrefix("constraint-") == true { return "Proposed rule: “\(summary)”" }
      return summary
    }
    guard let label = activity.label, !label.isEmpty else { return nil }
    return label
  }

  private var activity: BotActivity? {
    guard let activity = bot.activity, activity.state != "idle", activity.chatId == nil || activity.chatId == chatId else { return nil }
    if activity.state == "done" {
      return BotActivity(state: "done", label: Copy.done, chatId: activity.chatId)
    }
    guard let label = activity.label, !label.isEmpty else { return nil }
    return activity
  }

  static func elapsed(state: String, since: Date?, now: Date, reduceMotion: Bool) -> String? {
    guard performing.contains(state), let since else { return nil }
    let seconds = max(0, Int(now.timeIntervalSince(since)))
    guard seconds >= (reduceMotion ? 1 : 10) else { return nil }
    return seconds < 60 ? "\(seconds)s" : "\(seconds / 60)m \(seconds % 60)s"
  }
}

struct StatusLineFace: View {
  let bot: RosterBot
  let activity: BotActivity
  let words: String
  let performing: Bool
  let live: Bool

  var body: some View {
    Group {
      if performing {
        PerformingFace(
          spec: RosterFace.spec(for: bot),
          activity: ActivityState(server: activity.state),
          run: runSeed,
          words: words,
          size: FaceSize.status
        )
        .environment(\.facesPaused, !live)
      } else {
        BotFace(
          spec: RosterFace.spec(for: bot),
          size: FaceSize.status,
          activity: ActivityState(server: activity.state),
          seed: bot.id,
          forceStill: true
        )
      }
    }
    .frame(width: FaceSize.status, height: FaceSize.status)
    .accessibilityHidden(true)
  }

  private var runSeed: String {
    if let runId = bot.runId { return runId }
    let chat = activity.chatId ?? bot.id
    let start = activity.since?.timeIntervalSince1970 ?? 0
    return "\(chat):\(start)"
  }
}

struct LightBandText: View {
  let text: String
  let running: Bool
  @Environment(\.scenePhase) private var scenePhase

  static let period: Double = 1.8

  var body: some View {
    let base = Text(text).font(Typography.body.weight(.medium)).foregroundStyle(Palette.muted.opacity(running ? 0.65 : 1))
    if running {
      TimelineView(.animation(paused: scenePhase != .active)) { context in
        let phase = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: Self.period) / Self.period
        base.overlay {
          Text(text).font(Typography.body.weight(.medium)).foregroundStyle(Palette.foreground)
            .mask { Band(phase: phase) }
        }
      }
    } else {
      base
    }
  }

  struct Band: View {
    let phase: Double
    var body: some View {
      GeometryReader { geometry in
        let width = max(geometry.size.width * 0.55, 48)
        LinearGradient(
          stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.5), .init(color: .clear, location: 1)],
          startPoint: .topLeading,
          endPoint: .bottomTrailing
        )
        .frame(width: width)
        .offset(x: -width + (geometry.size.width + width * 1.4) * phase)
      }
    }
  }
}

import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI
#if os(iOS)
import AVKit
import UIKit
#endif

struct CallElapsedText: View {
  let since: Date
  var font: Font = Typography.caption

  var body: some View {
    TimelineView(.periodic(from: since, by: 1)) { tick in
      Text(CallClock.elapsed(since: since, now: tick.date))
        .font(font)
        .monospacedDigit()
        .contentTransition(.numericText())
    }
  }
}

struct LiveCallStrip: View {
  let calls: CallCoordinator
  let store: VoiceModeStore
  let key: String
  let title: String
  let face: RosterBot?
  @ReducedMotion private var reduceMotion
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @State private var endPulse = 0

  private var words: VoiceModeWords { VoiceModeWords(state: store.state, title: title) }

  private var statusLine: String {
    if calls.isAwaitingUnlock { return "Unlock your iPhone to talk" }
    if calls.isConnecting { return "Connecting…" }
    if calls.isMuted { return "Muted · microphone is off" }
    if store.asking { return "Microphone permission needed" }
    if let toolStatus = store.toolStatus, !toolStatus.isEmpty { return toolStatus }
    return words.text
  }

  private var pose: VoicePose? {
    if calls.isMuted || calls.isConnecting || calls.isAwaitingUnlock { return nil }
    return words.pose
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .center, spacing: 10) {
        if let face {
          RosterFace(bot: face, size: FaceSize.status, voice: pose)
            .accessibilityIdentifier("call.strip.face")
        }
        VStack(alignment: .leading, spacing: 2) {
          HStack(spacing: 6) {
            liveIndicator
            Text(title)
              .font(Typography.name)
              .foregroundStyle(Palette.foreground)
              .lineLimit(1)
            Spacer(minLength: 4)
            if let started = calls.context.connectedAt, calls.isConnected {
              CallElapsedText(since: started)
                .foregroundStyle(Palette.muted)
                .accessibilityIdentifier("call.strip.timer")
            } else {
              Text(calls.isAwaitingUnlock ? "Locked" : "Connecting")
                .font(Typography.caption)
                .foregroundStyle(Palette.muted)
            }
          }
          Text(statusLine)
            .font(Typography.meta)
            .foregroundStyle(Palette.muted)
            .lineLimit(2)
            .accessibilityIdentifier("call.strip.status")
          if let summary = calls.context.summary, calls.context.trigger != .userCall {
            HStack(spacing: 5) {
              Image(systemName: calls.context.trigger?.isUrgent == true ? "exclamationmark.circle.fill" : "calendar")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(calls.context.trigger?.isUrgent == true ? Palette.rosterInput : Palette.muted)
                .accessibilityHidden(true)
              Text(summary)
                .font(Typography.caption)
                .foregroundStyle(calls.context.trigger?.isUrgent == true ? Palette.rosterInput : Palette.muted)
                .lineLimit(1)
            }
            .accessibilityIdentifier("call.strip.context")
          }
        }
      }

      if store.asking {
        HStack(spacing: 8) {
          Text("Allow microphone access to speak with \(title).")
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
          Spacer(minLength: 4)
          Button("Allow mic") {
            Haptics.play(.tap)
            store.proceed()
          }
          .buttonStyle(.borderedProminent)
          .tint(Palette.primary)
          .foregroundStyle(Palette.primaryForeground)
          .controlSize(.small)
          .accessibilityIdentifier("call.strip.allowMic")
        }
      } else {
        HStack(spacing: 8) {
          if store.state.mic == .live && !calls.isMuted {
            DictationLevel(meter: store.meter)
          }
          Spacer(minLength: 4)
          callControls
        }
      }

      if store.capState == "warning" {
        Text(VoiceModeCopy.speechWarning)
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .background(Palette.accent.opacity(0.65), in: RoundedRectangle(cornerRadius: 21, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: 21, style: .continuous)
        .strokeBorder(Palette.border.opacity(0.8), lineWidth: 1)
    )
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("call.strip")
  }

  @ViewBuilder private var liveIndicator: some View {
    if calls.isMuted {
      Image(systemName: "mic.slash.fill")
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(Palette.muted)
        .accessibilityHidden(true)
    } else if words.lead == .speaker {
      Image(systemName: "speaker.wave.2.fill")
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(Palette.foreground)
        .accessibilityHidden(true)
    } else {
      Circle()
        .fill(calls.isConnected ? Palette.destructive : Palette.rosterInput)
        .frame(width: 8, height: 8)
        .phaseAnimator(reduceMotion ? [1.0] : [1.0, 0.35]) { dot, opacity in
          dot.opacity(opacity)
        } animation: { _ in .easeInOut(duration: 1.0) }
        .accessibilityHidden(true)
    }
  }

  @ViewBuilder private var callControls: some View {
    #if os(iOS)
    if #available(iOS 26.0, *), !reduceTransparency {
      GlassEffectContainer(spacing: 8) {
        controlButtons
      }
    } else {
      controlButtons
    }
    #else
    controlButtons
    #endif
  }

  private var controlButtons: some View {
    HStack(spacing: 8) {
      if store.state.phase == .listening && store.state.mic == .live && store.state.heard && !calls.isMuted {
        Button("Send") {
          Haptics.play(.send)
          store.sendNow()
        }
        .font(Typography.caption.weight(.semibold))
        .foregroundStyle(Palette.foreground)
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .modifier(CallControlSurface(tinted: false))
        .buttonStyle(TactilePressStyle(scale: 0.95))
        .accessibilityIdentifier("call.strip.sendNow")
      }

      if store.state.phase == .speaking {
        Button("Skip") {
          Haptics.play(.tap)
          store.skip()
        }
        .font(Typography.caption.weight(.semibold))
        .foregroundStyle(Palette.foreground)
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .modifier(CallControlSurface(tinted: false))
        .buttonStyle(TactilePressStyle(scale: 0.95))
        .accessibilityIdentifier("call.strip.skip")
      }

      Button {
        Haptics.play(.selection)
        calls.setMuted(!calls.isMuted)
      } label: {
        Image(systemName: calls.isMuted ? "mic.slash.fill" : "mic.fill")
          .font(.system(size: 14, weight: .semibold))
          .foregroundStyle(calls.isMuted ? Palette.primaryForeground : Palette.foreground)
          .frame(width: 44, height: 44)
          .modifier(CallControlSurface(tinted: calls.isMuted))
      }
      .buttonStyle(TactilePressStyle(scale: 0.92))
      .disabled(!calls.isConnected)
      .accessibilityLabel(calls.isMuted ? "Unmute microphone" : "Mute microphone")
      .accessibilityIdentifier("call.strip.mute")

      #if os(iOS)
      CallRoutePicker()
        .frame(width: 44, height: 44)
        .modifier(CallControlSurface(tinted: false))
        .accessibilityLabel("Audio output")
        .accessibilityIdentifier("call.strip.route")
      #endif

      Button {
        Haptics.play(.stop)
        endPulse &+= 1
        store.stop()
        calls.endCall()
      } label: {
        HStack(spacing: 5) {
          Image(systemName: "phone.down.fill")
            .font(.system(size: 13, weight: .semibold))
          Text("End")
            .font(Typography.caption.weight(.semibold))
        }
        .foregroundStyle(Palette.onDestructive)
        .padding(.horizontal, 14)
        .frame(minHeight: 44)
        .background(Palette.destructiveFill, in: Capsule())
        .impactPop(trigger: endPulse, scale: 1.08, hitstopMs: TactileMetrics.hitstopStopMs)
        .impactRing(trigger: endPulse, color: Palette.destructive, cornerRadius: 18, hitstopMs: TactileMetrics.hitstopStopMs)
      }
      .buttonStyle(TactilePressStyle(scale: 0.94))
      .accessibilityLabel("End call with \(title)")
      .accessibilityIdentifier("call.strip.end")
      .keyboardShortcut(.cancelAction)
    }
  }
}

struct ActiveCallBanner: View {
  let calls: CallCoordinator
  let room: RoomStore
  let openBot: @MainActor (String) -> Void
  var hiddenForBotId: String? = nil
  @ReducedMotion private var reduceMotion
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

  private var visibleBotId: String? {
    guard calls.isCallActive, let botId = calls.activeBotId, botId != hiddenForBotId else { return nil }
    return botId
  }

  var body: some View {
    if let botId = visibleBotId {
      let bot = room.bots.first(where: { $0.id == botId })
      let name = bot?.name ?? calls.activeBotName ?? "Botroom"
      HStack(spacing: 10) {
        Button {
          Haptics.play(.tap)
          openBot(botId)
        } label: {
          HStack(spacing: 10) {
            if let bot {
              RosterFace(bot: bot, size: FaceSize.header)
            } else {
              Image(systemName: "phone.fill")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Palette.destructive)
                .frame(width: 28, height: 28)
            }
            VStack(alignment: .leading, spacing: 1) {
              HStack(spacing: 6) {
                Circle()
                  .fill(Palette.destructive)
                  .frame(width: 7, height: 7)
                  .phaseAnimator(reduceMotion ? [1.0] : [1.0, 0.35]) { dot, opacity in
                    dot.opacity(opacity)
                  } animation: { _ in .easeInOut(duration: 1.0) }
                  .accessibilityHidden(true)
                Text("On a call with \(name)")
                  .font(Typography.meta.weight(.semibold))
                  .foregroundStyle(Palette.foreground)
                  .lineLimit(1)
              }
              HStack(spacing: 6) {
                if let started = calls.context.connectedAt, calls.isConnected {
                  CallElapsedText(since: started)
                    .foregroundStyle(Palette.muted)
                } else {
                  Text(calls.isAwaitingUnlock ? "Unlock iPhone" : "Connecting…")
                    .font(Typography.caption)
                    .foregroundStyle(Palette.muted)
                }
                if let summary = calls.context.summary, calls.context.trigger != .userCall {
                  Text("· \(summary)")
                    .font(Typography.caption)
                    .foregroundStyle(Palette.muted)
                    .lineLimit(1)
                }
              }
            }
            Spacer(minLength: 4)
          }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Return to call with \(name)")
        .accessibilityIdentifier("call.banner.return")

        Button {
          Haptics.play(.stop)
          calls.endCall()
        } label: {
          Image(systemName: "phone.down.fill")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Palette.onDestructive)
            .frame(width: 44, height: 44)
            .background(Palette.destructiveFill, in: Circle())
        }
        .buttonStyle(TactilePressStyle(scale: 0.92))
        .accessibilityLabel("End call with \(name)")
        .accessibilityIdentifier("call.banner.end")
      }
      .padding(.leading, 12)
      .padding(.trailing, 8)
      .padding(.vertical, 8)
      .modifier(CallBannerSurface(reduceTransparency: reduceTransparency))
      .frame(maxWidth: ConversationAppearance.width)
      .padding(.horizontal, 14)
      .padding(.bottom, 8)
      .frame(maxWidth: .infinity)
      .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("call.banner")
    }
  }
}

struct CallEndedSummaryCard: View {
  let summary: EndedCallSummary
  let room: RoomStore
  let onCallAgain: () -> Void
  let onDismiss: () -> Void
  @State private var transcript: CallTranscriptTarget?

  private var durationText: String {
    let minutes = summary.durationSeconds / 60
    let seconds = summary.durationSeconds % 60
    return minutes > 0 ? "\(minutes)m \(seconds)s" : "\(seconds)s"
  }

  private var subtitle: String {
    if let reason = summary.reason, !reason.isEmpty {
      return "\(durationText) · \(reason)"
    }
    if let title = summary.trigger?.bannerTitle, summary.trigger != .userCall {
      return "\(title) · \(durationText)"
    }
    return "Call ended · \(durationText)"
  }

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: "phone.fill")
        .font(.system(size: 13, weight: .semibold))
        .foregroundStyle(Palette.primary)
        .frame(width: 28, height: 28)
        .background(Palette.accent, in: Circle())
        .accessibilityHidden(true)

      VStack(alignment: .leading, spacing: 2) {
        Text("Call with \(summary.botName)")
          .font(Typography.meta.weight(.semibold))
          .foregroundStyle(Palette.foreground)
          .lineLimit(1)
        Text(subtitle)
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
          .lineLimit(1)
        ProfileAction("View transcript", identifier: "call.summary.transcript") {
          transcript = CallTranscriptTarget(id: summary.callId, botName: summary.botName)
        }
      }

      Spacer(minLength: 4)

      Button("Call again") {
        Haptics.play(.impact)
        onCallAgain()
      }
      .font(Typography.caption.weight(.semibold))
      .foregroundStyle(Palette.primary)
      .padding(.horizontal, 8)
      .frame(minHeight: 44)
      .contentShape(Rectangle())
      .buttonStyle(.plain)
      .accessibilityIdentifier("call.summary.again")

      Button {
        Haptics.play(.tap)
        onDismiss()
      } label: {
        Image(systemName: "xmark")
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(Palette.muted)
          .frame(width: 44, height: 44)
          .contentShape(Circle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Dismiss call summary")
      .accessibilityIdentifier("call.summary.dismiss")
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 9)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: 16, style: .continuous)
        .strokeBorder(Palette.border, lineWidth: 1)
    )
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("call.summary")
    .sheet(item: $transcript) { CallTranscriptSheet(target: $0, room: room) }
  }
}

struct ConversationCallButton: View {
  let bot: RosterBot
  let room: RoomStore
  let calls: CallCoordinator
  @ReducedMotion private var reduceMotion

  private var isThisBotActive: Bool { calls.activeBotId == bot.id }
  private var disabled: Bool { calls.isCallActive && !isThisBotActive }

  var body: some View {
    Button {
      if isThisBotActive {
        Haptics.play(.stop)
        calls.endCall()
      } else {
        Haptics.play(.impact)
        Task {
          _ = await calls.startOutgoingCall(botId: bot.id, botName: bot.name, chatId: room.chatIds[bot.id])
        }
      }
    } label: {
      if isThisBotActive {
        HStack(spacing: 5) {
          Image(systemName: "phone.down.fill")
            .font(.system(size: 12, weight: .semibold))
          if let started = calls.context.connectedAt, calls.isConnected {
            CallElapsedText(since: started)
          } else {
            Text("Calling")
              .font(Typography.caption.weight(.semibold))
          }
        }
        .foregroundStyle(Palette.onDestructive)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(Palette.destructiveFill, in: Capsule())
      } else {
        #if os(macOS)
        Label("Call \(bot.name)", systemImage: "phone")
        #else
        Image(systemName: "phone")
        #endif
      }
    }
    .disabled(disabled)
    .help(isThisBotActive ? "End call with \(bot.name)" : "Call \(bot.name)")
    .accessibilityLabel(isThisBotActive ? "End call with \(bot.name)" : "Call \(bot.name)")
    .accessibilityIdentifier("conversation.call")
  }
}

private struct CallControlSurface: ViewModifier {
  let tinted: Bool
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

  func body(content: Content) -> some View {
    if tinted {
      content.background(Palette.primary, in: Capsule())
    } else if !reduceTransparency {
      content.glassEffect(.regular.interactive(), in: Capsule())
    } else {
      content
        .background(Palette.card, in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.border, lineWidth: 1))
    }
  }
}

private struct CallBannerSurface: ViewModifier {
  let reduceTransparency: Bool

  func body(content: Content) -> some View {
    if !reduceTransparency {
      content.glassEffect(.regular.interactive(), in: Capsule())
    } else {
      content
        .background(Palette.card, in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.border, lineWidth: 1))
        .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
    }
  }
}

#if os(iOS)
struct CallRoutePicker: UIViewRepresentable {
  func makeUIView(context: Context) -> AVRoutePickerView {
    let picker = AVRoutePickerView()
    picker.prioritizesVideoDevices = false
    picker.tintColor = UIColor.label
    picker.activeTintColor = UIColor.systemIndigo
    return picker
  }

  func updateUIView(_ view: AVRoutePickerView, context: Context) {}
}
#endif

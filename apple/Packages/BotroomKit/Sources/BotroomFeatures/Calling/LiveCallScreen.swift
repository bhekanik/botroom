import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct LiveCallScreen: View {
  let calls: CallCoordinator
  let store: VoiceModeStore
  let bot: RosterBot
  @ReducedMotion private var reduceMotion
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @State private var endPulse = 0

  private var words: VoiceModeWords { VoiceModeWords(state: store.state, title: bot.name) }

  private var statusLine: String {
    if calls.isAwaitingUnlock { return "Unlock your iPhone to talk" }
    if calls.isConnecting { return "Connecting…" }
    if calls.isMuted { return "Muted" }
    if store.asking { return "Microphone permission needed" }
    if let toolStatus = store.toolStatus, !toolStatus.isEmpty { return toolStatus }
    switch store.state.phase {
    case .speaking: return "Speaking"
    case .thinking: return "Thinking…"
    case .listening: return store.state.mic == .live ? "Listening" : "Waiting for microphone"
    case .paused: return "Paused"
    case .idle, .transcribing, .sending: return "Connecting…"
    }
  }

  private var pose: VoicePose? {
    if calls.isMuted || calls.isConnecting || calls.isAwaitingUnlock { return nil }
    return words.pose
  }

  private var isLivePulseActive: Bool {
    !reduceMotion && calls.isConnected && !calls.isMuted && (store.state.phase == .speaking || store.state.phase == .listening)
  }

  var body: some View {
    VStack(spacing: 0) {
      if let error = calls.lastError {
        NoticeBar(words: error) { calls.dismissError() }
          .padding(.horizontal, 16)
          .padding(.top, 8)
          .frame(maxWidth: ConversationAppearance.width)
      }

      Spacer(minLength: 24)

      VStack(spacing: 20) {
        ZStack {
          if isLivePulseActive {
            Circle()
              .strokeBorder(
                store.state.phase == .speaking ? Palette.foreground.opacity(0.18) : Palette.muted.opacity(0.22),
                lineWidth: 2
              )
              .frame(width: FaceSize.hero + 34, height: FaceSize.hero + 34)
              .phaseAnimator([false, true]) { ring, expanded in
                ring
                  .scaleEffect(expanded ? 1.09 : 0.96)
                  .opacity(expanded ? 0.15 : 0.75)
              } animation: { _ in
                .easeInOut(duration: store.state.phase == .speaking ? 0.9 : 1.6)
              }
              .accessibilityHidden(true)
          }

          RosterFace(bot: bot, size: FaceSize.hero, voice: pose)
            .accessibilityIdentifier("call.screen.face")
        }
        .frame(width: FaceSize.hero + 44, height: FaceSize.hero + 44)

        VStack(spacing: 6) {
          Text(bot.name)
            .font(Typography.display)
            .foregroundStyle(Palette.foreground)
            .lineLimit(1)
            .accessibilityIdentifier("call.screen.name")

          HStack(spacing: 6) {
            if let started = calls.context.connectedAt, calls.isConnected {
              CallElapsedText(since: started, font: Typography.meta)
                .foregroundStyle(Palette.muted)
                .accessibilityIdentifier("call.screen.timer")
              Text("·")
                .font(Typography.meta)
                .foregroundStyle(Palette.muted)
                .accessibilityHidden(true)
            }
            Text(statusLine)
              .font(Typography.meta)
              .foregroundStyle(Palette.muted)
              .lineLimit(2)
              .multilineTextAlignment(.center)
              .accessibilityIdentifier("call.screen.status")
          }

          if let summary = calls.context.summary, calls.context.trigger != .userCall {
            HStack(spacing: 5) {
              Image(systemName: calls.context.trigger?.isUrgent == true ? "exclamationmark.circle.fill" : "calendar")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(calls.context.trigger?.isUrgent == true ? Palette.rosterInput : Palette.muted)
                .accessibilityHidden(true)
              Text(summary)
                .font(Typography.caption)
                .foregroundStyle(calls.context.trigger?.isUrgent == true ? Palette.rosterInput : Palette.muted)
                .lineLimit(2)
                .multilineTextAlignment(.center)
            }
            .padding(.top, 4)
            .accessibilityIdentifier("call.screen.context")
          }
        }
        .padding(.horizontal, 28)

        if store.asking {
          Button("Allow microphone") {
            Haptics.play(.tap)
            store.proceed()
          }
          .buttonStyle(.borderedProminent)
          .tint(Palette.primary)
          .foregroundStyle(Palette.primaryForeground)
          .accessibilityIdentifier("call.screen.allowMic")
        } else if store.state.mic == .live && !calls.isMuted {
          DictationLevel(meter: store.meter)
            .frame(height: 18)
            .accessibilityHidden(true)
        } else {
          Color.clear.frame(height: 18).accessibilityHidden(true)
        }

        if store.capState == "warning" {
          Text(VoiceModeCopy.speechWarning)
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 28)
        }
      }

      Spacer(minLength: 32)

      VStack(spacing: 16) {
        if store.state.phase == .speaking && !store.state.interruptible {
          Button("Skip") {
            Haptics.play(.tap)
            store.skip()
          }
          .font(Typography.meta.weight(.semibold))
          .foregroundStyle(Palette.foreground)
          .padding(.horizontal, 18)
          .frame(minHeight: 40)
          .modifier(LiveCallCircleSurface(tinted: false, capsule: true))
          .buttonStyle(TactilePressStyle(scale: 0.95))
          .accessibilityIdentifier("call.screen.skip")
        }

        controlsContainer
      }
      .padding(.bottom, 36)
      .padding(.horizontal, 24)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Palette.background)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("call.screen")
  }

  @ViewBuilder private var controlsContainer: some View {
    if !reduceTransparency {
      GlassEffectContainer(spacing: 24) {
        controlRow
      }
    } else {
      controlRow
    }
  }

  private var controlRow: some View {
    HStack(spacing: 28) {
      VStack(spacing: 8) {
        Button {
          Haptics.play(.selection)
          calls.setMuted(!calls.isMuted)
        } label: {
          Image(systemName: calls.isMuted ? "mic.slash.fill" : "mic.fill")
            .font(.system(size: 22, weight: .semibold))
            .foregroundStyle(calls.isMuted ? Palette.primaryForeground : Palette.foreground)
            .frame(width: 64, height: 64)
            .modifier(LiveCallCircleSurface(tinted: calls.isMuted, capsule: false))
        }
        .buttonStyle(TactilePressStyle(scale: 0.92))
        .disabled(!calls.isConnected)
        .accessibilityLabel(calls.isMuted ? "Unmute microphone" : "Mute microphone")
        .accessibilityIdentifier("call.screen.mute")

        Text(calls.isMuted ? "Unmute" : "Mute")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }

      #if os(iOS)
      VStack(spacing: 8) {
        CallRoutePicker()
          .frame(width: 64, height: 64)
          .modifier(LiveCallCircleSurface(tinted: false, capsule: false))
          .accessibilityLabel("Audio output")
          .accessibilityIdentifier("call.screen.route")

        Text("Audio")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }
      #endif

      VStack(spacing: 8) {
        Button {
          Haptics.play(.stop)
          endPulse &+= 1
          store.stop()
          calls.endCall()
        } label: {
          Image(systemName: "phone.down.fill")
            .font(.system(size: 24, weight: .semibold))
            .foregroundStyle(Palette.onDestructive)
            .frame(width: 64, height: 64)
            .background(Palette.destructiveFill, in: Circle())
            .impactPop(trigger: endPulse, scale: 1.08, hitstopMs: TactileMetrics.hitstopStopMs)
            .impactRing(trigger: endPulse, color: Palette.destructive, cornerRadius: 32, hitstopMs: TactileMetrics.hitstopStopMs)
        }
        .buttonStyle(TactilePressStyle(scale: 0.92))
        .accessibilityLabel("End call with \(bot.name)")
        .accessibilityIdentifier("call.screen.end")
        .keyboardShortcut(.cancelAction)

        Text("End")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }
    }
  }
}

private struct LiveCallCircleSurface: ViewModifier {
  let tinted: Bool
  let capsule: Bool
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

  func body(content: Content) -> some View {
    if capsule {
      if tinted {
        content.background(Palette.primary, in: Capsule())
      } else if !reduceTransparency {
        content.glassEffect(.regular.interactive(), in: Capsule())
      } else {
        content
          .background(Palette.card, in: Capsule())
          .overlay(Capsule().strokeBorder(Palette.border, lineWidth: 1))
      }
    } else {
      if tinted {
        content.background(Palette.primary, in: Circle())
      } else if !reduceTransparency {
        content.glassEffect(.regular.interactive(), in: Circle())
      } else {
        content
          .background(Palette.card, in: Circle())
          .overlay(Circle().strokeBorder(Palette.border, lineWidth: 1))
      }
    }
  }
}

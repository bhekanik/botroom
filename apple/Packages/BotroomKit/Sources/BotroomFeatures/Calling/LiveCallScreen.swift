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
  @State private var showTranscript = true

  private var words: VoiceModeWords { VoiceModeWords(state: store.state, title: bot.name) }

  private var statusLine: String {
    if calls.isAwaitingUnlock { return "Unlock your iPhone to talk" }
    if calls.isConnecting { return "Connecting…" }
    if calls.isMuted { return "Muted" }
    if store.asking { return "Microphone permission needed" }
    switch store.state.phase {
    case .speaking: return "Speaking"
    case .thinking: return "Thinking…"
    case .listening: return store.state.mic == .live ? "Listening" : "Waiting for microphone"
    case .paused: return "Paused"
    case .idle, .transcribing, .sending: return "Connecting…"
    }
  }

  private var activeLookupLabel: String? {
    guard let label = store.toolStatus?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty else {
      return nil
    }
    return label
  }

  private var pose: VoicePose? {
    if calls.isMuted || calls.isConnecting || calls.isAwaitingUnlock { return nil }
    return words.pose
  }

  private var performingActivity: ActivityState? {
    guard !calls.isMuted, !calls.isConnecting, !calls.isAwaitingUnlock else { return nil }
    if store.state.phase == .speaking { return nil }
    if let toolStatus = store.toolStatus, !toolStatus.isEmpty { return .working }
    if store.state.phase == .thinking { return .thinking }
    let botState = ActivityState(server: bot.activity?.state)
    if botState == .thinking || botState == .working || botState == .writing { return botState }
    return nil
  }

  private var performingRunSeed: String {
    if let runId = bot.runId, !runId.isEmpty { return runId }
    let started = calls.context.connectedAt?.timeIntervalSince1970 ?? 0
    return "\(bot.id):call:\(Int(started)):\(store.state.turns)"
  }

  private var isLivePulseActive: Bool {
    !reduceMotion && calls.isConnected && !calls.isMuted && (store.state.phase == .speaking || store.state.phase == .listening || performingActivity != nil)
  }

  var body: some View {
    VStack(spacing: 0) {
      if let error = calls.lastError {
        NoticeBar(words: error) { calls.dismissError() }
          .padding(.horizontal, 16)
          .padding(.top, 8)
          .frame(maxWidth: ConversationAppearance.width)
      }

      Spacer(minLength: showTranscript && !store.callTranscript.isEmpty ? 12 : 24)

      VStack(spacing: showTranscript && !store.callTranscript.isEmpty ? 14 : 20) {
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

          if let performingActivity {
            PerformingFace(
              spec: RosterFace.spec(for: bot),
              activity: performingActivity,
              run: performingRunSeed,
              words: statusLine,
              size: FaceSize.hero
            )
            .accessibilityIdentifier("call.screen.face")
          } else {
            RosterFace(bot: bot, size: FaceSize.hero, voice: pose)
              .accessibilityIdentifier("call.screen.face")
          }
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

          if let lookup = activeLookupLabel {
            HStack(spacing: 6) {
              ProgressView()
                .controlSize(.mini)
                .accessibilityHidden(true)
              Text(lookup)
                .font(Typography.caption)
                .foregroundStyle(Palette.foreground)
                .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(Palette.card, in: Capsule())
            .overlay(Capsule().strokeBorder(Palette.border, lineWidth: 1))
            .padding(.top, 4)
            .accessibilityLabel("Checking in background: \(lookup)")
            .accessibilityIdentifier("call.screen.lookup")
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

      if showTranscript {
        readAlongTranscript
          .padding(.top, 16)
          .padding(.horizontal, 24)
          .frame(maxWidth: ConversationAppearance.width)
      }

      Spacer(minLength: showTranscript ? 16 : 32)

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

  @ViewBuilder private var readAlongTranscript: some View {
    if store.callTranscript.isEmpty {
      if calls.isConnected {
        Text("Live transcript appears as you talk")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted.opacity(0.75))
          .multilineTextAlignment(.center)
          .padding(.vertical, 8)
          .accessibilityIdentifier("call.screen.transcriptEmpty")
      }
    } else {
      ScrollViewReader { proxy in
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 14) {
            ForEach(store.callTranscript) { entry in
              VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                  Text(entry.speaker == .user ? "You" : bot.name)
                    .font(Typography.caption.weight(.semibold))
                    .foregroundStyle(entry.speaker == .user ? Palette.muted : Palette.foreground.opacity(0.72))
                  if !entry.isFinal {
                    Circle()
                      .fill(Palette.primary)
                      .frame(width: 5, height: 5)
                      .accessibilityHidden(true)
                  }
                }
                Text(entry.text)
                  .font(Typography.body)
                  .foregroundStyle(entry.speaker == .user ? Palette.foreground.opacity(0.86) : Palette.foreground)
                  .multilineTextAlignment(.leading)
                  .fixedSize(horizontal: false, vertical: true)
                  .textSelection(.enabled)
              }
              .frame(maxWidth: .infinity, alignment: .leading)
              .id(entry.id)
              .accessibilityElement(children: .combine)
            }
          }
          .padding(.vertical, 12)
        }
        .frame(maxHeight: 220)
        .scrollIndicators(.hidden)
        .mask(
          LinearGradient(
            stops: [
              .init(color: .clear, location: 0),
              .init(color: .black, location: 0.1),
              .init(color: .black, location: 0.94),
              .init(color: .clear, location: 1),
            ],
            startPoint: .top,
            endPoint: .bottom
          )
        )
        .onChange(of: store.callTranscript) { _, entries in
          guard let lastId = entries.last?.id else { return }
          if reduceMotion {
            proxy.scrollTo(lastId, anchor: .bottom)
          } else {
            withAnimation(.easeOut(duration: 0.2)) {
              proxy.scrollTo(lastId, anchor: .bottom)
            }
          }
        }
        .accessibilityIdentifier("call.screen.transcriptList")
      }
    }
  }

  private var controlButtonSize: CGFloat {
    #if os(iOS)
    58
    #else
    64
    #endif
  }

  private var controlRow: some View {
    HStack(spacing: 20) {
      #if os(iOS)
      VStack(spacing: 8) {
        CallRoutePicker()
          .frame(width: controlButtonSize, height: controlButtonSize)
          .modifier(LiveCallCircleSurface(tinted: false, capsule: false))
          .accessibilityLabel("Audio output")
          .accessibilityIdentifier("call.screen.route")

        Text("Speaker")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }
      #endif

      VStack(spacing: 8) {
        Button {
          Haptics.play(.selection)
          calls.setMuted(!calls.isMuted)
        } label: {
          Image(systemName: calls.isMuted ? "mic.slash.fill" : "mic.fill")
            .font(.system(size: 21, weight: .semibold))
            .foregroundStyle(calls.isMuted ? Palette.primaryForeground : Palette.foreground)
            .frame(width: controlButtonSize, height: controlButtonSize)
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

      VStack(spacing: 8) {
        Button {
          Haptics.play(.selection)
          if reduceMotion {
            showTranscript.toggle()
          } else {
            withAnimation(.easeInOut(duration: 0.2)) {
              showTranscript.toggle()
            }
          }
        } label: {
          Image(systemName: showTranscript ? "text.bubble.fill" : "text.bubble")
            .font(.system(size: 20, weight: .semibold))
            .foregroundStyle(showTranscript ? Palette.primaryForeground : Palette.foreground)
            .frame(width: controlButtonSize, height: controlButtonSize)
            .modifier(LiveCallCircleSurface(tinted: showTranscript, capsule: false))
        }
        .buttonStyle(TactilePressStyle(scale: 0.92))
        .accessibilityLabel(showTranscript ? "Hide live transcript" : "Show live transcript")
        .accessibilityIdentifier("call.screen.transcript")

        Text("Transcript")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }

      VStack(spacing: 8) {
        Button {
          Haptics.play(.stop)
          endPulse &+= 1
          store.stop()
          calls.endCall()
        } label: {
          Image(systemName: "phone.down.fill")
            .font(.system(size: 23, weight: .semibold))
            .foregroundStyle(Palette.onDestructive)
            .frame(width: controlButtonSize, height: controlButtonSize)
            .background(Palette.destructiveFill, in: Circle())
            .impactPop(trigger: endPulse, scale: 1.08, hitstopMs: TactileMetrics.hitstopStopMs)
            .impactRing(trigger: endPulse, color: Palette.destructive, cornerRadius: controlButtonSize / 2, hitstopMs: TactileMetrics.hitstopStopMs)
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

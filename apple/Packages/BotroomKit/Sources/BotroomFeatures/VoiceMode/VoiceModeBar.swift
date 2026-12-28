import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct VoiceModeBar: View {
  let store: VoiceModeStore
  let key: String
  let title: String
  let address: BotroomAddress
  var face: RosterBot? = nil
  @Environment(CallCoordinator.self) private var calls: CallCoordinator?

  private var activeCall: CallCoordinator? {
    guard let calls = calls ?? CallCoordinator.installed,
          let botId = face?.id,
          calls.activeBotId == botId,
          calls.isCallActive else { return nil }
    return calls
  }

  private var row: VoiceBarContent<VoiceSessionState>? {
    guard activeCall == nil else { return nil }
    if store.isOn(key) { return store.asking ? .permission : .activity(store.state) }
    return store.notice(for: key).map { .notice($0) }
  }

  var body: some View {
    ComposerExpansion(row) { row in
      Group {
        switch row {
        case .permission: VoiceModeAskRow(store: store)
        case .activity(let state): VoiceModeStatusRow(store: store, state: state, title: title, face: face)
        case .notice(let notice): VoiceModeNoticeRow(store: store, key: key, notice: notice, address: address)
        }
      }
      .padding(.horizontal, 6).padding(.top, 6)
    }
  }
}

struct VoiceModeWords {
  let state: VoiceSessionState
  let title: String

  enum Lead: Equatable { case progress, dot, speaker, pause }

  var lead: Lead {
    switch state.phase {
    case .listening where state.mic == .live: .dot
    case .thinking where state.mic == .live: .dot
    case .speaking: .speaker
    case .paused: .pause
    default: .progress
    }
  }

  var text: String {
    let live = state.mic == .live
    switch state.phase {
    case .idle: return "Starting voice mode…"
    case .listening: return live ? (state.heard ? "Hearing you · sends on pause" : "Listening") : "Waiting for the microphone"
    case .transcribing: return "Transcribing…"
    case .sending: return "Sending…"
    case .thinking: return live ? "\(title) is thinking · listening" : "\(title) is thinking…"
    case .speaking:
      return state.interruptible && live ? "\(title) is speaking · talk to interrupt" : "\(title) is speaking"
    case .paused:
      if state.paused == .manual { return "Paused · mic off" }
      if state.paused == .typing { return "Paused while typing · mic off" }
      return "Paused · mic off"
    }
  }

  var pose: VoicePose? {
    switch state.phase {
    case .listening where state.mic == .live: .listening
    case .speaking: .speaking
    default: nil
    }
  }
}

private struct VoiceModeStatusRow: View {
  let store: VoiceModeStore
  let state: VoiceSessionState
  let title: String
  let face: RosterBot?
  @ReducedMotion private var reduceMotion

  private var words: VoiceModeWords { VoiceModeWords(state: state, title: title) }

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 10) {
          status.lineLimit(1)
          if state.mic == .live { DictationLevel(meter: store.meter) }
          Spacer(minLength: 4)
          actions
        }
        VStack(alignment: .leading, spacing: 4) {
          status
          HStack(spacing: 10) {
            if state.mic == .live { DictationLevel(meter: store.meter) }
            Spacer(minLength: 4)
            actions
          }
        }
        .padding(.top, 8)
      }
      if store.capState == "warning" {
        Text(VoiceModeCopy.speechWarning).font(Typography.caption).foregroundStyle(Palette.muted)
          .padding(.leading, face == nil ? 18 : 38).padding(.bottom, 6)
      }
    }
    .modifier(DictationRow())
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer.voiceMode")
  }

  private var status: some View {
    HStack(spacing: 10) {
      if let face {
        RosterFace(bot: face, size: FaceSize.status, voice: words.pose)
          .padding(2)
          .overlay(
            Circle().strokeBorder(
              state.mic == .live
                ? Palette.destructive.opacity(0.55)
                : state.phase == .speaking
                  ? Palette.foreground.opacity(0.25)
                  : .clear,
              lineWidth: 2
            )
          )
          .accessibilityIdentifier("composer.voiceMode.face")
      }
      lead
      Text(words.text).accessibilityIdentifier("composer.voiceMode.status")
    }
  }

  @ViewBuilder private var lead: some View {
    switch words.lead {
    case .dot:
      Circle().fill(Palette.destructive).frame(width: 8, height: 8)
        .phaseAnimator(reduceMotion ? [1.0] : [1.0, 0.4]) { dot, opacity in dot.opacity(opacity) } animation: { _ in .easeInOut(duration: 1) }
        .accessibilityHidden(true)
    case .speaker:
      Image(systemName: "speaker.wave.2").font(.system(size: 13, weight: .medium)).foregroundStyle(Palette.muted).accessibilityHidden(true)
    case .pause:
      Image(systemName: "pause.fill").font(.system(size: 12, weight: .medium)).foregroundStyle(Palette.muted).accessibilityHidden(true)
    case .progress:
      Image(systemName: "waveform")
        .font(.system(size: 13, weight: .medium))
        .foregroundStyle(Palette.muted)
        .symbolEffect(.variableColor.iterative, isActive: !reduceMotion)
        .accessibilityHidden(true)
    }
  }

  private var actions: some View {
    HStack(spacing: 4) {
      if state.phase == .listening && state.mic == .live && state.heard {
        Button("Send now") {
          Haptics.play(.send)
          store.sendNow()
        }.modifier(DictationAction()).accessibilityIdentifier("composer.voiceMode.sendNow")
      }
      if state.phase == .speaking {
        Button {
          Haptics.play(.tap)
          store.rewind()
        } label: {
          Label("Rewind 15 seconds", systemImage: "gobackward.15")
            .labelStyle(.iconOnly)
            .font(.system(size: 14, weight: .medium))
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 34))
        .foregroundStyle(Palette.foreground)
        .accessibilityLabel("Rewind 15 seconds")
        .accessibilityIdentifier("composer.voiceMode.rewind")
        Button("Pause") {
          Haptics.play(.tap)
          store.pauseManual()
        }.modifier(DictationAction()).accessibilityIdentifier("composer.voiceMode.pause")
        Button("Skip") {
          Haptics.play(.tap)
          store.skip()
        }.modifier(DictationAction(quiet: true)).accessibilityIdentifier("composer.voiceMode.skip")
      }
      if state.phase == .paused && state.paused == .manual {
        Button("Resume") {
          Haptics.play(.tap)
          store.resumeManual()
        }.modifier(DictationAction()).accessibilityIdentifier("composer.voiceMode.resume")
      }
      #if os(macOS)
      Text("Esc").font(Typography.caption).foregroundStyle(Palette.muted).fixedSize().padding(.horizontal, 4)
      #endif
      Button {
        Haptics.play(.soft)
        store.stop()
      } label: {
        HStack(spacing: 5) {
          Image(systemName: "stop.fill").font(.system(size: 10, weight: .bold))
          Text("Stop").font(Typography.caption.weight(.semibold))
        }
        .foregroundStyle(Palette.destructive)
        .padding(.horizontal, 12)
        .frame(minHeight: 34)
        .background(Palette.destructive.opacity(0.14), in: Capsule())
        .frame(minHeight: 44)
        .contentShape(Rectangle())
      }
      .buttonStyle(TactilePressStyle(scale: 0.94))
      .accessibilityLabel("Stop")
      .accessibilityIdentifier("composer.voiceMode.stop")
      .keyboardShortcut(.cancelAction)
    }
  }
}

private struct VoiceModeAskRow: View {
  let store: VoiceModeStore

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text("Botroom hears you only while the strip says Listening, and sends what you say to \(store.destination ?? "your dictation provider") to turn it into text.")
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 8).padding(.trailing, 8)
      HStack(spacing: 4) {
        Spacer()
        Button(Copy.cancel) {
          Haptics.play(.soft)
          store.stop()
        }.accessibilityIdentifier("composer.voiceMode.cancel")
          .modifier(DictationAction(quiet: true))
        Button("Continue") {
          Haptics.play(.tap)
          store.proceed()
        }.accessibilityIdentifier("composer.voiceMode.continue")
          .modifier(DictationAction())
      }
    }
    .modifier(DictationRow())
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer.voiceMode")
  }
}

private struct VoiceModeNoticeRow: View {
  let store: VoiceModeStore
  let key: String
  let notice: DictationNotice
  let address: BotroomAddress
  @Environment(\.openURL) private var openURL
  @Environment(SettingsRoute.self) private var settingsRoute: SettingsRoute?

  var body: some View {
    HStack(alignment: .top, spacing: 4) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 4) {
          Text(notice.message).lineLimit(1).fixedSize()
          Spacer(minLength: 4)
          fix
        }
        VStack(alignment: .leading, spacing: 0) {
          Text(notice.message).fixedSize(horizontal: false, vertical: true).padding(.vertical, notice.action == nil ? 11 : 0).padding(.top, notice.action == nil ? 0 : 11)
          fix.padding(.leading, -10)
        }
      }
      dismiss
    }
    .modifier(DictationRow())
    .accessibilityElement(children: .contain)
    .accessibilityAddTraits(.isStaticText)
    .accessibilityIdentifier("composer.voiceMode.notice")
  }

  @ViewBuilder private var fix: some View {
    if let action = notice.action {
      Button(DictationNoticeRow.words(action)) {
        if let settingsRoute, action == .voiceSettings {
          settingsRoute.place = .voice
        } else if let settingsRoute, action == .usage {
          settingsRoute.place = .usage
        } else if let url = DictationNoticeRow.url(action, address: address) {
          openURL(url)
        }
      }
      .modifier(DictationAction()).accessibilityIdentifier("composer.voiceMode.fix")
    }
  }

  private var dismiss: some View {
    Button {
      Haptics.play(.soft)
      store.dismissNotice(key)
    } label: {
      Image(systemName: "xmark").font(.system(size: 12, weight: .semibold)).frame(width: 44, height: 44).contentShape(Rectangle())
    }
    .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 28))
    .foregroundStyle(Palette.muted)
    .accessibilityLabel("Dismiss").accessibilityIdentifier("composer.voiceMode.dismiss")
  }
}

struct VoiceModeButton: View {
  let store: VoiceModeStore
  let key: String
  let blocked: Bool

  private var on: Bool { store.isOn(key) }

  var body: some View {
    Button {
      if on || !blocked {
        Haptics.play(on ? .soft : .impact)
        store.toggle(key)
      }
    } label: {
      Image(systemName: "waveform")
        .font(.system(size: 16, weight: .semibold))
        .foregroundStyle(on ? Palette.destructive : Palette.foreground)
        .frame(width: 36, height: 36)
        .background(on ? Palette.destructive.opacity(0.15) : Palette.accent, in: Circle())
        .frame(width: 44, height: 44)
        .contentShape(Rectangle())
    }
    .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 36, hoverOpacity: 0.92))
    .opacity(blocked && !on ? 0.4 : 1)
    .help(on ? stopHelp : blocked ? VoiceModeCopy.finishDictating : VoiceModeCopy.start)
    .accessibilityLabel(on ? VoiceModeCopy.stop : VoiceModeCopy.startLabel)
    .accessibilityHint(blocked && !on ? VoiceModeCopy.finishDictating : "")
    .accessibilityAddTraits(on ? .isSelected : [])
    .accessibilityIdentifier("composer.voiceMode.toggle")
  }

  private var stopHelp: String {
    #if os(macOS)
    "Stop voice mode · Esc"
    #else
    VoiceModeCopy.stop
    #endif
  }
}

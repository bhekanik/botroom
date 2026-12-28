import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct DictationBar: View {
  let store: DictationStore
  let draft: DictationDraft
  let address: BotroomAddress

  private var row: VoiceBarContent<DictationMachine.Phase>? {
    switch store.phase {
    case .idle: store.notice(for: draft.botId).map { .notice($0) }
    case .asking: .permission
    case .starting, .recording, .keeping, .transcribing: .activity(store.phase)
    }
  }

  var body: some View {
    ComposerExpansion(row) { row in
      Group {
        switch row {
        case .permission: DictationAskRow(store: store)
        case .activity(let phase): DictationProgressRow(store: store, phase: phase)
        case .notice(let notice): DictationNoticeRow(store: store, draft: draft, notice: notice, address: address)
        }
      }
      .padding(.horizontal, 6).padding(.top, 6)
    }
  }
}

struct DictationRow: ViewModifier {
  func body(content: Content) -> some View {
    content
      .font(Typography.meta)
      .foregroundStyle(Palette.foreground)
      .padding(.leading, 12).padding(.trailing, 4).padding(.vertical, 2)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .background(Palette.accent.opacity(0.6), in: RoundedRectangle(cornerRadius: 21))
  }
}

private struct DictationProgressRow: View {
  let store: DictationStore
  let phase: DictationMachine.Phase
  @ReducedMotion private var reduceMotion

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 10) {
        status.lineLimit(1)
        if recording { measures }
        Spacer(minLength: 4)
        cancel
      }
      VStack(alignment: .leading, spacing: 4) {
        status
        HStack(spacing: 10) {
          if recording { measures }
          Spacer(minLength: 4)
          cancel
        }
      }
      .padding(.top, 8)
    }
    .modifier(DictationRow())
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer.dictation")
  }

  private var recording: Bool { phase == .recording }

  private var status: some View {
    HStack(spacing: 8) {
      if recording {
        Circle().fill(Palette.destructive).frame(width: 8, height: 8)
          .phaseAnimator(reduceMotion ? [1.0] : [1.0, 0.4]) { dot, opacity in dot.opacity(opacity) } animation: { _ in .easeInOut(duration: 1) }
          .accessibilityHidden(true)
      } else {
        Image(systemName: "waveform").font(.system(size: 13, weight: .medium)).foregroundStyle(Palette.muted)
          .symbolEffect(.variableColor.iterative, isActive: !reduceMotion)
          .accessibilityHidden(true)
      }
      Text(words).accessibilityIdentifier("composer.dictation.status")
    }
  }

  private var words: AttributedString {
    var text: AttributedString
    switch phase {
    case .recording:
      text = AttributedString("Listening")
      if let destination = store.destination {
        var place = AttributedString(" · \(destination)")
        place.foregroundColor = Palette.muted
        text += place
      }
    case .transcribing, .keeping: text = AttributedString("Transcribing")
    default: text = AttributedString("Waiting for the microphone")
    }
    return text
  }

  private var measures: some View {
    HStack(spacing: 10) {
      DictationLevel(meter: store.meter)
      TimelineView(.periodic(from: store.recordingSince ?? .now, by: 0.5)) { context in
        Text("\(clock(elapsed(context.date))) / \(clock(Int(store.maxSeconds)))")
          .monospacedDigit().foregroundStyle(Palette.muted).lineLimit(1).fixedSize()
          .accessibilityIdentifier("composer.dictation.time")
      }
    }
  }

  private var cancel: some View {
    Button(Copy.cancel) {
      Haptics.play(.soft)
      store.cancel()
    }
      .buttonStyle(TactilePressStyle(scale: 0.95, hoverCornerRadius: 10))
      .fontWeight(.medium)
      .padding(.horizontal, 10)
      .frame(minHeight: 44).contentShape(Rectangle())
      .fixedSize()
      #if os(iOS)
      .keyboardShortcut(.cancelAction)
      #else
      .help("Esc to cancel")
      #endif
      .accessibilityIdentifier("composer.dictation.cancel")
  }

  private func elapsed(_ now: Date) -> Int {
    min(Int(store.maxSeconds), max(0, Int(now.timeIntervalSince(store.recordingSince ?? now))))
  }

  private func clock(_ total: Int) -> String { "\(total / 60):\(String(format: "%02d", total % 60))" }
}

struct DictationLevel: View {
  let meter: DictationMeter
  @ReducedMotion private var reduceMotion
  private static let bars = [0.5, 0.9, 1.2, 0.8, 0.55]

  var body: some View {
    HStack(spacing: 3) {
      ForEach(Self.bars, id: \.self) { weight in
        Capsule().fill(Palette.foreground.opacity(0.65)).frame(width: 3, height: 16)
          .scaleEffect(y: reduceMotion ? 0.45 : min(1.2, 0.18 + meter.level * weight))
          .animation(reduceMotion ? nil : .easeOut(duration: 0.09), value: meter.level)
      }
    }
    .frame(height: 20)
    .accessibilityHidden(true)
  }
}

private struct DictationAskRow: View {
  let store: DictationStore

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text("Botroom hears you only while the strip says Listening, and sends what you say to \(store.destination ?? "your dictation provider") to turn it into text.")
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 8).padding(.trailing, 8)
      HStack(spacing: 4) {
        Spacer()
        Button(Copy.cancel) {
          Haptics.play(.soft)
          store.cancel()
        }.accessibilityIdentifier("composer.dictation.cancel")
          .modifier(DictationAction(quiet: true))
        Button("Continue") {
          Haptics.play(.tap)
          store.proceed()
        }.accessibilityIdentifier("composer.dictation.continue")
          .modifier(DictationAction())
      }
    }
    .modifier(DictationRow())
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer.dictation")
  }
}

struct DictationNoticeRow: View {
  let store: DictationStore
  let draft: DictationDraft
  let notice: DictationNotice
  let address: BotroomAddress
  @Environment(\.openURL) private var openURL
  @Environment(SettingsRoute.self) private var settingsRoute: SettingsRoute?

  private var kept: Bool { store.keepsRecording(for: draft.botId) }

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 4) {
        Text(notice.message).lineLimit(1).fixedSize()
        Spacer(minLength: 4)
        actions
      }
      VStack(alignment: .leading, spacing: 0) {
        Text(notice.message).fixedSize(horizontal: false, vertical: true).padding(.top, 8).padding(.trailing, 8)
        HStack(spacing: 4) {
          Spacer(minLength: 0)
          actions
        }
      }
    }
    .modifier(DictationRow())
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer.dictation.notice")
  }

  private var actions: some View {
    HStack(spacing: 4) {
      if let action = notice.action {
        Button(words(action)) {
          if let settingsRoute, action == .voiceSettings {
            settingsRoute.place = .voice
          } else if let settingsRoute, action == .usage {
            settingsRoute.place = .usage
          } else if let url = url(action) {
            openURL(url)
          }
        }
        .modifier(DictationAction(quiet: kept)).accessibilityIdentifier("composer.dictation.fix")
      }
      if kept {
        Button("Discard") {
          Haptics.play(.soft)
          store.dismiss(draft.botId)
        }
          .modifier(DictationAction(quiet: true)).accessibilityIdentifier("composer.dictation.discard")
        Button("Retry") {
          Haptics.play(.tap)
          store.retry(draft)
        }
          .modifier(DictationAction()).accessibilityIdentifier("composer.dictation.retry")
      } else {
        Button {
          Haptics.play(.soft)
          store.dismiss(draft.botId)
        } label: {
          Image(systemName: "xmark").font(.system(size: 12, weight: .semibold)).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 28))
        .foregroundStyle(Palette.muted)
        .accessibilityLabel("Dismiss").accessibilityIdentifier("composer.dictation.dismiss")
      }
    }
  }

  private func words(_ action: DictationNotice.Action) -> String { Self.words(action) }

  private func url(_ action: DictationNotice.Action) -> URL? { Self.url(action, address: address) }

  static func words(_ action: DictationNotice.Action) -> String {
    switch action {
    case .voiceSettings: "Open Voice settings"
    case .usage: "Open Usage & limits"
    case .systemSettings: Copy.openSettings
    }
  }

  static func url(_ action: DictationNotice.Action, address: BotroomAddress) -> URL? {
    switch action {
    case .voiceSettings: address.url("/?settings=voice")
    case .usage: address.url("/?settings=usage")
    case .systemSettings:
      #if os(iOS)
      URL(string: UIApplication.openSettingsURLString)
      #else
      URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
      #endif
    }
  }
}

struct DictationAction: ViewModifier {
  var quiet = false

  func body(content: Content) -> some View {
    content
      .buttonStyle(TactilePressStyle(scale: 0.95, hoverCornerRadius: 10))
      .fontWeight(.medium)
      .foregroundStyle(quiet ? Palette.muted : Palette.foreground)
      .padding(.horizontal, 10)
      .frame(minHeight: 44).contentShape(Rectangle())
      .fixedSize()
  }
}

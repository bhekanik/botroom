import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct ComposerFeedback: Equatable {
  let owner: ObjectIdentifier
  let sends: Int
  let notice: ComposerNotice?
  let retry: ReplyRetryResult?

  func cue(after previous: Self, active: Bool) -> Haptics.Kind? {
    guard active, owner == previous.owner else { return nil }
    if let notice, notice != .checking, notice != previous.notice || sends > previous.sends { return .error }
    if case .refused = retry, retry != previous.retry { return .error }
    return sends > previous.sends ? .send : nil
  }
}

enum ComposerControl {
  case voice, send, stop, hidden
}

struct ComposerActionSlot<Content: View>: View {
  let control: ComposerControl
  let style: PersonBubbleStyle
  let feedback: ComposerFeedback
  @Environment(\.scenePhase) private var scenePhase
  @State private var sendPulse = 0
  @ViewBuilder var content: () -> Content
  @ReducedMotion private var reduced

  var body: some View {
    ZStack {
      content()
        .id(control)
        .transition(reduced ? .opacity : .offset(y: control == .voice ? -5 : 5).combined(with: .opacity))
    }
    .frame(width: TactileMetrics.minimumTouchTarget, height: TactileMetrics.minimumTouchTarget)
    .animation(TactileMotion.change(reduced: reduced), value: control)
    .impactRing(trigger: sendPulse, color: style.sendFill, cornerRadius: 22)
    .onChange(of: feedback) { previous, current in
      guard let cue = current.cue(after: previous, active: scenePhase == .active) else { return }
      if cue == .send { sendPulse &+= 1 }
      Haptics.play(cue)
    }
  }
}

enum VoiceBarContent<Progress: Equatable>: Equatable {
  case permission
  case activity(Progress)
  case notice(DictationNotice)
}

struct ComposerExpansion<Value: Equatable, Content: View>: View {
  let value: Value?
  @ViewBuilder let content: (Value) -> Content
  @ReducedMotion private var reduced
  @State private var displayed: Value?

  init(_ value: Value?, @ViewBuilder content: @escaping (Value) -> Content) {
    self.value = value
    self.content = content
    _displayed = State(initialValue: value)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let displayed {
        content(displayed)
          .transition(reduced ? .opacity : .offset(y: 6).combined(with: .opacity))
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .clipped()
    .allowsHitTesting(value != nil)
    .accessibilityHidden(value == nil)
    .onChange(of: value) { _, next in
      withAnimation(TactileMotion.change(reduced: reduced)) { displayed = next }
    }
  }
}

struct ComposerSendButton: View {
  let enabled: Bool
  let style: PersonBubbleStyle
  let send: () -> Void

  var body: some View {
    Button(action: send) {
      Image(systemName: "arrow.up")
        .font(.system(size: 17, weight: .semibold))
        .frame(width: 44, height: 44)
        .contentShape(Rectangle())
    }
    .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 36, hoverOpacity: 0))
    .foregroundStyle(enabled ? (style.tinted ? style.foreground : Palette.background) : Palette.muted.opacity(0.45))
    .background {
      Circle().fill(enabled ? style.sendFill : Palette.accent).padding(4)
        .overlay {
          if enabled, let edge = style.edge {
            Circle().strokeBorder(edge, lineWidth: 1).padding(4)
          }
        }
    }
    .disabled(!enabled)
    .accessibilityLabel(Copy.send)
  }
}

private extension PersonBubbleStyle {
  var sendFill: Color { tinted ? background : Palette.foreground }
}

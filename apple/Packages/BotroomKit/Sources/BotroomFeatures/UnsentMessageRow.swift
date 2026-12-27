import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct UnsentMessageRow: View {
  static let dismissDistance: CGFloat = 96

  let entry: PendingOperation
  let composer: ComposerStore
  let connected: Bool
  let working: Bool
  @GestureState private var drag: CGFloat = 0
  @ReducedMotion private var reduceMotion

  var body: some View {
    HStack(spacing: 4) {
      Text(entry.text ?? "").font(Typography.caption).lineLimit(2).textSelection(.enabled)
      Spacer(minLength: 4)
      TimelineView(.periodic(from: .now, by: 1)) { context in
        Button(entry.state == .unknown ? Copy.check : Copy.sendAgain) {
          Task {
            if entry.state == .unknown { await composer.check(entry.id) }
            else { await composer.sendAgain(entry.id, working: working) }
          }
        }
        .disabled(entry.state == .unknown
          ? !connected || composer.busy || composer.recovering || waits(context.date)
          : !composer.canSendAgain(connected: connected, now: context.date))
      }
      DismissCross(identifier: "composer.unsent.dismiss", action: dismiss)
        .disabled(!composer.canDiscard(entry))
    }
    .padding(.leading, 8)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 10))
    .contentShape(Rectangle())
    .offset(x: drag)
    .opacity(1 - min(1, -drag / Self.dismissDistance) * 0.5)
    .animation(reduceMotion ? nil : TactileMotion.snappy, value: drag == 0)
    .transition(.opacity)
    #if os(iOS)
    .simultaneousGesture(
      DragGesture(minimumDistance: 16)
        .updating($drag) { value, drag, _ in
          if Self.isDismissing(value.translation) { drag = value.translation.width }
        }
        .onEnded { value in
          if Self.dismisses(value.translation, predicted: value.predictedEndTranslation) { dismiss() }
        }
    )
    #endif
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer.unsent")
  }

  static func dismisses(_ translation: CGSize, predicted: CGSize) -> Bool {
    isDismissing(translation) && min(translation.width, predicted.width) <= -dismissDistance
  }

  static func isDismissing(_ translation: CGSize) -> Bool {
    translation.width < 0 && abs(translation.width) > abs(translation.height)
  }

  private func dismiss() {
    guard composer.canDiscard(entry) else { return }
    Haptics.play(.soft)
    withAnimation(reduceMotion ? nil : TactileMotion.snappy) { composer.discard(entry.id) }
  }

  private func waits(_ now: Date) -> Bool {
    if case .tooMany(let until) = composer.notice { return until > now }
    return false
  }
}

struct DismissCross: View {
  let identifier: String
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(systemName: "xmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(Palette.muted)
        .frame(width: 44, height: 44).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .help("Dismiss")
    .accessibilityLabel("Dismiss")
    .accessibilityIdentifier(identifier)
  }
}

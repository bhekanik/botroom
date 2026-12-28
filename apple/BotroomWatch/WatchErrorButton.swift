import SwiftUI

struct WatchErrorButton: View, Animatable {
  static let height: CGFloat = 100
  let message: String
  let reduced: Bool
  var progress: CGFloat
  let dismiss: () -> Void

  nonisolated var animatableData: CGFloat {
    get { progress }
    set { progress = newValue }
  }

  var body: some View {
    ViewThatFits(in: .vertical) {
      button
      ScrollView { button }
    }
    .frame(height: Self.height - 4)
    .background(Color.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    .padding(.horizontal, 4)
    .padding(.bottom, 4)
    .opacity(max(0, 2 * progress - 1))
    .background(.black, ignoresSafeAreaEdges: .bottom)
    .compositingGroup()
    .opacity(reduced ? min(1, progress * 2) : 1)
    .offset(y: reduced ? 0 : (Self.height + 16) * (1 - progress))
    .transaction { $0.animation = nil }
  }

  private var button: some View {
    Button(action: dismiss) {
      HStack(alignment: .top, spacing: 6) {
        Text(message)
          .font(.caption2)
          .foregroundStyle(.orange)
          .frame(maxWidth: .infinity)
          .multilineTextAlignment(.center)
          .fixedSize(horizontal: false, vertical: true)
        Image(systemName: "xmark")
          .font(.system(size: 10, weight: .semibold))
          .foregroundStyle(.secondary)
          .accessibilityHidden(true)
      }
      .padding(.horizontal, 6)
      .padding(.vertical, 6)
      .frame(minHeight: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityHint("Dismisses this message")
  }
}

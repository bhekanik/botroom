import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct ArrivalPulse: ViewModifier {
  let conversation: ConversationStore
  let row: String
  let bot: RosterBot
  @State private var lit = false
  @AccessibilityFocusState private var focused: Bool
  @ReducedMotion private var reduceMotion
  @Environment(\.colorScheme) private var scheme

  private var arrival: Int? { conversation.pulsedRow == row ? conversation.pulseRevision : nil }

  func body(content: Content) -> some View {
    content
      .background {
        RoundedRectangle(cornerRadius: 24, style: .continuous)
          .fill(color.opacity(lit ? 0.12 : 0))
          .padding(.horizontal, -12)
          .padding(.vertical, -4)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
      .accessibilityFocused($focused)
      .task(id: arrival) {
        guard let arrival else { return }
        let fade = Animation.easeOut(duration: reduceMotion ? 0.08 : 0.18)
        do { try await Task.sleep(for: .milliseconds(Self.settle)) } catch { return }
        withAnimation(fade) { lit = true }
        focused = true
        try? await Task.sleep(for: .milliseconds(600))
        withAnimation(fade) { lit = false }
        conversation.finishPulse(arrival)
      }
  }

  private var color: Color {
    let ink = FacePalette.shared.body(RosterFace.spec(for: bot).color, theme: scheme == .dark ? .dark : .light)
    return Color(.sRGB, red: ink.red, green: ink.green, blue: ink.blue, opacity: ink.alpha)
  }

  #if os(iOS)
  static let settle = 350
  #else
  static let settle = 120
  #endif
}

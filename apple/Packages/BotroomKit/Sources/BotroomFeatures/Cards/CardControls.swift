import BotroomDesign
import BotroomFaces
import SwiftUI

enum CardLayout {
  #if os(macOS)
  static let isPhone = false
  #else
  static let isPhone = true
  #endif
  static let bodyMaxHeight: CGFloat = 220
  static let skillMaxHeight: CGFloat = 288
}

struct CardButtonStyle: ButtonStyle {
  var hoverCornerRadius: CGFloat = 12
  var hoverOpacity: Double = 0.55

  func makeBody(configuration: Configuration) -> some View {
    TactilePressStyle(scale: 0.97, pressedOpacity: 0.86, hoverCornerRadius: hoverCornerRadius, hoverOpacity: hoverOpacity)
      .makeBody(configuration: configuration)
  }
}

struct CardButton: View {
  enum Kind { case primary, secondary, destructive, quiet }
  let label: String
  let kind: Kind
  var dimmed: Double = 1
  var identifier: String? = nil
  let action: () -> Void

  static func visualOpacity(for dimmed: Double) -> Double {
    guard dimmed < 1 else { return 1 }
    return dimmed >= 0.6 ? 0.72 : 0.55
  }

  var body: some View {
    Button {
      Haptics.play(kind == .destructive ? .impact : .tap)
      action()
    } label: {
      Text(label)
        .font(CardLayout.isPhone ? Typography.name : Typography.meta.weight(.medium))
        .foregroundStyle(ink)
        .frame(maxWidth: CardLayout.isPhone ? .infinity : nil, minHeight: CardLayout.isPhone ? 48 : 34)
        .padding(.horizontal, CardLayout.isPhone ? 16 : 14)
        .background(kind == .primary ? Palette.primary : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay {
          if kind == .secondary || kind == .destructive {
            RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(kind == .destructive ? Palette.destructive.opacity(0.6) : Palette.border, lineWidth: 1)
          }
        }
        .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
    .buttonStyle(CardButtonStyle(hoverCornerRadius: 12, hoverOpacity: kind == .primary ? 0 : 0.55))
    .opacity(Self.visualOpacity(for: dimmed))
    .disabled(dimmed < 1)
    .accessibilityIdentifier(identifier ?? "card.button.\(label)")
  }

  private var ink: Color {
    switch kind {
    case .primary: Palette.primaryForeground
    case .secondary: Palette.foreground
    case .destructive: Palette.destructive
    case .quiet: Palette.muted
    }
  }
}

struct ThresholdLine: View {
  var body: some View {
    LinearGradient(colors: [.clear, Palette.primary, Palette.primary, .clear], startPoint: .leading, endPoint: .trailing)
      .frame(height: 2)
      .padding(.horizontal, 1)
  }
}

struct CardDisclosure<Content: View>: View {
  let label: String
  @State private var open = false
  @ReducedMotion private var reduceMotion
  @ViewBuilder var content: () -> Content

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Button {
        Haptics.play(.soft)
        withAnimation(reduceMotion ? nil : TactileMotion.snappy) { open.toggle() }
      } label: {
        HStack(spacing: 6) {
          Image(systemName: "chevron.right")
            .font(.system(size: 11, weight: .medium))
            .rotationEffect(.degrees(open ? 90 : 0))
            .accessibilityHidden(true)
          Text(label).font(Typography.meta).multilineTextAlignment(.leading)
        }
        .foregroundStyle(Palette.muted)
        .padding(.horizontal, 4)
        .frame(minHeight: CardLayout.isPhone ? 36 : 24, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .contentShape(Rectangle())
      }
      .buttonStyle(TactilePressStyle(scale: 0.98, hoverCornerRadius: 8))
      .accessibilityIdentifier("card.disclosure")
      if open {
        content()
          .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
      }
    }
  }
}

struct MoreBelowFade: ViewModifier {
  var active = true
  private static let height: CGFloat = 24

  func body(content: Content) -> some View {
    if active {
      content
        .contentMargins(.bottom, Self.height, for: .scrollContent)
        .mask {
          VStack(spacing: 0) {
            Rectangle()
            LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: Self.height)
          }
        }
    } else {
      content
    }
  }
}

struct MeasuredScroll<Content: View>: View {
  var limit = CardLayout.bodyMaxHeight
  var fades = false
  @State private var height: CGFloat = 0
  @ViewBuilder var content: () -> Content

  var body: some View {
    if height > limit {
      ScrollView { measured }
        .scrollIndicatorsFlash(onAppear: true)
        .modifier(MoreBelowFade(active: fades))
        .frame(height: limit)
    } else {
      measured
    }
  }

  private var measured: some View {
    content().onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
  }
}

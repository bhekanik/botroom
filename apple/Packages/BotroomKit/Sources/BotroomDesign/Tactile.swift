import SwiftUI

public enum TactileMetrics {
  public static let minimumTouchTarget: CGFloat = 44
  public static let coyoteSlop: CGFloat = 16
  public static let hitstopSendMs: Int = 45
  public static let hitstopStopMs: Int = 60
  public static let hitstopApproveMs: Int = 70
}

public enum TactileMotion {
  public static let press = Animation.spring(response: 0.2, dampingFraction: 0.78)
  public static let snappy = Animation.spring(response: 0.28, dampingFraction: 0.84)
  public static let gentle = Animation.spring(response: 0.34, dampingFraction: 0.88)
  public static let impact = Animation.spring(response: 0.24, dampingFraction: 0.56)
  public static let hover = Animation.easeOut(duration: 0.14)

  public static func change(reduced: Bool) -> Animation {
    .easeOut(duration: reduced ? 0.08 : 0.16)
  }
}

public struct TactilePressStyle: ButtonStyle {
  public var scale: CGFloat
  public var pressedOpacity: Double
  public var hoverCornerRadius: CGFloat?
  public var hoverOpacity: Double

  public init(scale: CGFloat = 0.97, pressedOpacity: Double = 0.88, hoverCornerRadius: CGFloat? = nil, hoverOpacity: Double = 0.72) {
    self.scale = scale
    self.pressedOpacity = pressedOpacity
    self.hoverCornerRadius = hoverCornerRadius
    self.hoverOpacity = hoverOpacity
  }

  public func makeBody(configuration: Configuration) -> some View {
    TactilePressBody(configuration: configuration, scale: scale, pressedOpacity: pressedOpacity,
                     hoverCornerRadius: hoverCornerRadius, hoverOpacity: hoverOpacity)
  }
}

private struct TactilePressBody: View {
  let configuration: ButtonStyleConfiguration
  let scale: CGFloat
  let pressedOpacity: Double
  let hoverCornerRadius: CGFloat?
  let hoverOpacity: Double
  @State private var hovered = false
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @AppStorage("appearance.reduceMotion") private var appReduced = false

  private var reduced: Bool { systemReduced || appReduced }

  var body: some View {
    configuration.label
      .background {
        if let radius = hoverCornerRadius {
          RoundedRectangle(cornerRadius: radius, style: .continuous)
            .fill(Palette.accent.opacity(configuration.isPressed ? min(1, hoverOpacity + 0.18) : hovered ? hoverOpacity : 0))
        }
      }
      .scaleEffect(configuration.isPressed && !reduced ? scale : 1)
      .opacity(configuration.isPressed ? pressedOpacity : 1)
      .animation(reduced ? nil : TactileMotion.press, value: configuration.isPressed)
      .animation(reduced ? nil : TactileMotion.hover, value: hovered)
      #if os(macOS)
      .onHover { hovered = $0 }
      #endif
  }
}

public struct TactileIconStyle: ButtonStyle {
  public var scale: CGFloat
  public var hoverSize: CGFloat
  public var hoverOpacity: Double

  public init(scale: CGFloat = 0.9, hoverSize: CGFloat = 34, hoverOpacity: Double = 0.78) {
    self.scale = scale
    self.hoverSize = hoverSize
    self.hoverOpacity = hoverOpacity
  }

  public func makeBody(configuration: Configuration) -> some View {
    TactileIconBody(configuration: configuration, scale: scale, hoverSize: hoverSize, hoverOpacity: hoverOpacity)
  }
}

private struct TactileIconBody: View {
  let configuration: ButtonStyleConfiguration
  let scale: CGFloat
  let hoverSize: CGFloat
  let hoverOpacity: Double
  @State private var hovered = false
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @AppStorage("appearance.reduceMotion") private var appReduced = false

  private var reduced: Bool { systemReduced || appReduced }

  var body: some View {
    configuration.label
      .background {
        Circle()
          .fill(Palette.accent.opacity(configuration.isPressed ? min(1, hoverOpacity + 0.18) : hovered ? hoverOpacity : 0))
          .frame(width: hoverSize, height: hoverSize)
      }
      .scaleEffect(configuration.isPressed && !reduced ? scale : 1)
      .opacity(configuration.isPressed ? 0.85 : 1)
      .animation(reduced ? nil : TactileMotion.press, value: configuration.isPressed)
      .animation(reduced ? nil : TactileMotion.hover, value: hovered)
      #if os(macOS)
      .onHover { hovered = $0 }
      #endif
  }
}

public struct TactileHoverPlate<S: Shape>: ViewModifier {
  let shape: S
  let opacity: Double
  @State private var hovered = false
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @AppStorage("appearance.reduceMotion") private var appReduced = false

  private var reduced: Bool { systemReduced || appReduced }

  public init(shape: S, opacity: Double = 0.75) {
    self.shape = shape
    self.opacity = opacity
  }

  public func body(content: Content) -> some View {
    content
      .background {
        shape.fill(Palette.accent.opacity(hovered ? opacity : 0))
      }
      .animation(reduced ? nil : TactileMotion.hover, value: hovered)
      #if os(macOS)
      .onHover { hovered = $0 }
      #endif
  }
}

public struct ImpactRingModifier<T: Equatable>: ViewModifier {
  let trigger: T
  let color: Color
  let cornerRadius: CGFloat
  let hitstopMs: Int
  @State private var active = false
  @State private var expanding = false
  @State private var revision = 0
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @AppStorage("appearance.reduceMotion") private var appReduced = false

  private var reduced: Bool { systemReduced || appReduced }

  public func body(content: Content) -> some View {
    content
      .overlay {
        if active {
          RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            .strokeBorder(color.opacity(expanding ? 0 : 0.72), lineWidth: expanding ? 1 : 2.2)
            .scaleEffect(expanding && !reduced ? 1.16 : 1.0)
            .allowsHitTesting(false)
        }
      }
      .onChange(of: trigger) { _, _ in
        revision &+= 1
        let current = revision
        active = true
        expanding = false
        Task {
          if hitstopMs > 0 && !reduced {
            try? await Task.sleep(for: .milliseconds(hitstopMs))
          }
          guard revision == current, !Task.isCancelled else { return }
          withAnimation(reduced ? .easeOut(duration: 0.08) : .easeOut(duration: 0.22)) {
            expanding = true
          }
          try? await Task.sleep(for: .milliseconds(reduced ? 90 : 230))
          guard revision == current, !Task.isCancelled else { return }
          active = false
          expanding = false
        }
      }
  }
}

public struct ImpactPopModifier<T: Equatable>: ViewModifier {
  let trigger: T
  let peakScale: CGFloat
  let hitstopMs: Int
  @State private var popped = false
  @State private var revision = 0
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @AppStorage("appearance.reduceMotion") private var appReduced = false

  private var reduced: Bool { systemReduced || appReduced }

  public func body(content: Content) -> some View {
    content
      .scaleEffect(popped && !reduced ? peakScale : 1)
      .animation(reduced ? nil : TactileMotion.impact, value: popped)
      .onChange(of: trigger) { _, _ in
        guard !reduced else { return }
        revision &+= 1
        let current = revision
        popped = true
        Task {
          try? await Task.sleep(for: .milliseconds(max(35, hitstopMs)))
          guard revision == current, !Task.isCancelled else { return }
          popped = false
        }
      }
  }
}

public extension View {
  func tactileHover<S: Shape>(in shape: S, opacity: Double = 0.75) -> some View {
    modifier(TactileHoverPlate(shape: shape, opacity: opacity))
  }

  func impactRing<T: Equatable>(trigger: T, color: Color = Palette.foreground, cornerRadius: CGFloat = 18, hitstopMs: Int = TactileMetrics.hitstopSendMs) -> some View {
    modifier(ImpactRingModifier(trigger: trigger, color: color, cornerRadius: cornerRadius, hitstopMs: hitstopMs))
  }

  func impactPop<T: Equatable>(trigger: T, scale: CGFloat = 1.14, hitstopMs: Int = TactileMetrics.hitstopSendMs) -> some View {
    modifier(ImpactPopModifier(trigger: trigger, peakScale: scale, hitstopMs: hitstopMs))
  }
}

import SwiftUI

public struct BotroomGlassSurface<S: InsettableShape>: ViewModifier {
  public let shape: S
  public let interactive: Bool
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

  public init(shape: S, interactive: Bool = true) {
    self.shape = shape
    self.interactive = interactive
  }

  public func body(content: Content) -> some View {
    if reduceTransparency {
      content
        .background(Palette.card, in: shape)
        .clipShape(shape)
        .overlay(shape.strokeBorder(Palette.border, lineWidth: 1))
    } else {
      content
        .clipShape(shape)
        .glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
    }
  }
}

public extension View {
  func botroomGlass<S: InsettableShape>(in shape: S, interactive: Bool = true) -> some View {
    modifier(BotroomGlassSurface(shape: shape, interactive: interactive))
  }
}

public struct BotroomSwitchToggleStyle: ToggleStyle {
  public init() {}

  public func makeBody(configuration: Configuration) -> some View {
    Toggle(isOn: configuration.$isOn) {
      configuration.label
    }
    .toggleStyle(.switch)
    .tint(Palette.toggleOn)
  }
}

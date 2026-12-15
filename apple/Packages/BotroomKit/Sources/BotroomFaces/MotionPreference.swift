import SwiftUI

public enum MotionPreference {
  public static let storageKey = "appearance.reduceMotion"

  public static func reduced(system: Bool, app: Bool) -> Bool { system || app }
}

public struct MotionPreferences: ViewModifier {
  @AppStorage(MotionPreference.storageKey) private var appReduced = false

  public init() {}

  public func body(content: Content) -> some View {
    content.environment(\.appReduceMotion, appReduced)
  }
}

extension EnvironmentValues {
  @Entry var appReduceMotion = false
}

@propertyWrapper public struct ReducedMotion: DynamicProperty {
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @Environment(\.appReduceMotion) private var appReduced

  public init() {}
  public var wrappedValue: Bool { MotionPreference.reduced(system: systemReduced, app: appReduced) }
}

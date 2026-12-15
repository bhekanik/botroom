import SwiftUI
#if os(iOS)
import UIKit
#endif

public enum AppearancePreference: String, CaseIterable, Identifiable {
  case system, light, dark

  public static let storageKey = "appearance.colorScheme"
  public var id: String { rawValue }

  public var title: String {
    switch self {
    case .system: Copy.followSystem
    case .light: Copy.lightAppearance
    case .dark: Copy.darkAppearance
    }
  }

  public var colorScheme: ColorScheme? {
    switch self {
    case .system: nil
    case .light: .light
    case .dark: .dark
    }
  }
}

public enum AccentPreference: String, CaseIterable, Identifiable {
  case bot, neutral

  public static let storageKey = "appearance.accent"
  public var id: String { rawValue }

  public var title: String {
    switch self {
    case .bot: Copy.botColorAccent
    case .neutral: Copy.neutralAccent
    }
  }
}

public struct AppearancePreferences: ViewModifier {
  @AppStorage(AppearancePreference.storageKey) private var appearance = AppearancePreference.system

  public init() {}

  public func body(content: Content) -> some View {
    #if os(iOS)
    content.background { AppearanceWindow(preference: appearance).frame(width: 0, height: 0) }
    #else
    content.preferredColorScheme(appearance.colorScheme)
    #endif
  }
}

#if os(iOS)
private struct AppearanceWindow: UIViewRepresentable {
  let preference: AppearancePreference

  func makeUIView(context: Context) -> AppearanceWindowView { AppearanceWindowView() }

  func updateUIView(_ view: AppearanceWindowView, context: Context) {
    view.preference = preference
    view.apply()
  }
}

private final class AppearanceWindowView: UIView {
  var preference = AppearancePreference.system

  override func didMoveToWindow() {
    super.didMoveToWindow()
    apply()
  }

  func apply() {
    DispatchQueue.main.async { [weak self] in
      guard let self, let window = self.window else { return }
      let style: UIUserInterfaceStyle = switch self.preference {
      case .system: .unspecified
      case .light: .light
      case .dark: .dark
      }
      if window.overrideUserInterfaceStyle != style { window.overrideUserInterfaceStyle = style }
    }
  }
}
#endif

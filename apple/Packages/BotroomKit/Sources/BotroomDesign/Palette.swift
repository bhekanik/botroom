import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

public nonisolated enum Palette {
  public static let background = dynamic(light: 0xFAFAFA, dark: 0x0A0A0A, lightHigh: 0xFFFFFF, darkHigh: 0x000000)
  public static let card = dynamic(light: 0xFFFFFF, dark: 0x151515, lightHigh: 0xFFFFFF, darkHigh: 0x121212)
  public static let accent = dynamic(light: 0xF0F0F0, dark: 0x222222, lightHigh: 0xE5E5E5, darkHigh: 0x2E2E2E)
  public static let border = dynamic(light: 0xE3E3E3, dark: 0x282828, lightHigh: 0x767676, darkHigh: 0x8E8E8E)
  public static let input = dynamic(light: 0x868686, dark: 0x717171, lightHigh: 0x525252, darkHigh: 0xA3A3A3)
  public static let foreground = dynamic(light: 0x0F0F0F, dark: 0xF2F2F2, lightHigh: 0x000000, darkHigh: 0xFFFFFF)
  public static let muted = dynamic(light: 0x5D5D5D, dark: 0xA1A1A1, lightHigh: 0x3A3A3A, darkHigh: 0xC8C8C8)
  public static let primary = dynamic(light: 0x161616, dark: 0xBDBDBD, lightHigh: 0x000000, darkHigh: 0xFFFFFF)
  public static let primaryForeground = dynamic(light: 0xFAFAFA, dark: 0x0F0F0F, lightHigh: 0xFFFFFF, darkHigh: 0x000000)
  public static let info = dynamic(light: 0x504FD5, dark: 0x939FF8, lightHigh: 0x3534B0, darkHigh: 0xB4BCFF)
  public static let destructive = dynamic(light: 0xC32132, dark: 0xF96A6D, lightHigh: 0x9B1322, darkHigh: 0xFF8A8D)
  public static let destructiveFill = dynamic(light: 0xC32132, dark: 0xC92A37, lightHigh: 0x9B1322, darkHigh: 0xB51F2C)
  public static let onDestructive = Color.white
  public static let toggleOn = dynamic(light: 0x248A3D, dark: 0x30D158, lightHigh: 0x1B6E2E, darkHigh: 0x34D960)
  public static let rosterInput = dynamic(light: 0x9A6100, dark: 0xE1AF4A, lightHigh: 0x7A4B00, darkHigh: 0xF4C86A)
  public static let rosterApproval = dynamic(light: 0x764AB2, dark: 0xB494ED, lightHigh: 0x5A3096, darkHigh: 0xCEB5FF)

  static func dynamic(light: UInt32, dark: UInt32, lightHigh: UInt32? = nil, darkHigh: UInt32? = nil) -> Color {
    let lh = lightHigh ?? light
    let dh = darkHigh ?? dark
    #if canImport(UIKit)
    return Color(uiColor: UIColor { traits in
      let isDark = traits.userInterfaceStyle == .dark
      let isHigh = traits.accessibilityContrast == .high
      if isDark { return UIColor(hex: isHigh ? dh : dark) }
      return UIColor(hex: isHigh ? lh : light)
    })
    #elseif canImport(AppKit)
    return Color(nsColor: NSColor(name: nil) { appearance in
      let match = appearance.bestMatch(from: [
        .accessibilityHighContrastDarkAqua,
        .accessibilityHighContrastAqua,
        .darkAqua,
        .aqua,
      ])
      switch match {
      case .accessibilityHighContrastDarkAqua: return NSColor(hex: dh)
      case .accessibilityHighContrastAqua: return NSColor(hex: lh)
      case .darkAqua: return NSColor(hex: dark)
      default: return NSColor(hex: light)
      }
    })
    #endif
  }
}

#if canImport(UIKit)
nonisolated extension UIColor {
  convenience init(hex: UInt32) {
    self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
  }
}
#elseif canImport(AppKit)
nonisolated extension NSColor {
  convenience init(hex: UInt32) {
    self.init(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
  }
}
#endif

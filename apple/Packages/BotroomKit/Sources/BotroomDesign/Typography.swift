import CoreText
import SwiftUI

public enum Typography {
  public static func registerFonts() {
    for name in ["Geist-Variable", "GeistMono-Variable"] {
      guard let url = Bundle.module.url(forResource: name, withExtension: "ttf", subdirectory: "Fonts")
        ?? Bundle.module.url(forResource: name, withExtension: "ttf") else { continue }
      CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
    }
  }

  #if os(macOS)
  static let scale: (caption: CGFloat, meta: CGFloat, body: CGFloat, name: CGFloat, title: CGFloat, display: CGFloat) = (12, 13, 15, 14, 17, 24)
  #else
  static let scale: (caption: CGFloat, meta: CGFloat, body: CGFloat, name: CGFloat, title: CGFloat, display: CGFloat) = (13, 15, 17, 17, 20, 28)
  #endif

  public static let caption = Font.custom("Geist", size: scale.caption, relativeTo: .caption).weight(.medium)
  public static let meta = Font.custom("Geist", size: scale.meta, relativeTo: .subheadline)
  public static let body = Font.custom("Geist", size: scale.body, relativeTo: .body)
  public static let name = Font.custom("Geist", size: scale.name, relativeTo: .headline).weight(.semibold)
  public static let title = Font.custom("Geist", size: scale.title, relativeTo: .title3).weight(.semibold)
  public static let display = Font.custom("Geist", size: scale.display, relativeTo: .title).weight(.semibold)
  public static let mono = Font.custom("Geist Mono", size: scale.body - 2, relativeTo: .body)
}

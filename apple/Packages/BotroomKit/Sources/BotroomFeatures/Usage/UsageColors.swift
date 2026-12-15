import BotroomCore
import BotroomDesign
import SwiftUI

enum UsageColors {
  static func source(_ source: UsageSource) -> Color {
    switch source {
    case .subscriptionModel: adaptive(0x2A78D6, 0x3987E5)
    case .openrouter: adaptive(0xEB6834, 0xD95926)
    case .nativeAgent: adaptive(0x1BAF7A, 0x199E70)
    case .cloudComputer: adaptive(0x6250D6, 0x9085E9)
    case .workerComputer: adaptive(0x008300, 0x008300)
    case .manual: adaptive(0xEDA100, 0xC98500)
    case .localModel: adaptive(0xE34948, 0xE66767)
    case .customModel: adaptive(0x6B7A99, 0x8E9CC0)
    case .speech: adaptive(0x00A5B5, 0x14A3A8)
    case .webSearch: adaptive(0xC4459A, 0xD673B4)
    }
  }

  static func meter(_ state: UsageReport.LimitState) -> Color {
    switch state {
    case .ok: Palette.foreground.opacity(0.45)
    case .warning: rgb(0xFAB219)
    case .reached: Palette.destructive
    }
  }

  static let warningMark = adaptive(0xC98500, 0xFAB219)

  private static func adaptive(_ light: UInt32, _ dark: UInt32) -> Color { Color(UsageTint(light: rgb(light), dark: rgb(dark))) }

  private static func rgb(_ hex: UInt32) -> Color {
    Color(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
  }
}

private struct UsageTint: ShapeStyle, Hashable {
  let light: Color
  let dark: Color
  func resolve(in environment: EnvironmentValues) -> Color.Resolved { (environment.colorScheme == .dark ? dark : light).resolve(in: environment) }
}

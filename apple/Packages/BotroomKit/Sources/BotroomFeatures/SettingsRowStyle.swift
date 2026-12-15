import BotroomDesign
import SwiftUI

struct SettingsIconBadge: View {
  let systemImage: String
  let color: Color

  #if os(macOS)
  private let boxSize: CGFloat = 24
  private let cornerRadius: CGFloat = 6
  private let symbolSize: CGFloat = 12
  #else
  private let boxSize: CGFloat = 28
  private let cornerRadius: CGFloat = 7
  private let symbolSize: CGFloat = 14
  #endif

  var body: some View {
    ZStack {
      RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        .fill(color.gradient)
      Image(systemName: systemImage)
        .font(.system(size: symbolSize, weight: .semibold))
        .foregroundStyle(.white)
    }
    .frame(width: boxSize, height: boxSize)
    .accessibilityHidden(true)
  }
}

struct SettingsRowLabel: View {
  let title: String
  var subtitle: String? = nil
  let systemImage: String
  let color: Color
  var titleColor: Color = Palette.foreground

  var body: some View {
    HStack(spacing: 12) {
      SettingsIconBadge(systemImage: systemImage, color: color)
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
          .font(Typography.body)
          .foregroundStyle(titleColor)
        if let subtitle, !subtitle.isEmpty {
          Text(subtitle)
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
    }
  }
}

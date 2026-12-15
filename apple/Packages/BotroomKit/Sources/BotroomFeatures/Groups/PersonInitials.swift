import BotroomDesign
import SwiftUI

struct PersonInitials: View {
  let name: String
  let size: CGFloat
  private var initials: String {
    name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
  }
  var body: some View {
    Text(initials).font(.system(size: size * 0.38, weight: .medium)).foregroundStyle(Palette.foreground)
      .lineLimit(1).minimumScaleFactor(0.5)
      .frame(width: size, height: size).background(Palette.accent, in: Circle())
      .accessibilityHidden(true)
  }
}

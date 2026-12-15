import BotroomDesign
import SwiftUI

enum ConversationAppearance {
  static let width: CGFloat = 728
  static let gutter: CGFloat = 24
  static let name = Typography.name
  static let preview = Typography.meta
  static let caption = Typography.caption
  #if os(macOS)
  static let header = Typography.title
  #else
  static let header = Typography.name
  #endif
}

struct ConversationComposerBackground: View {
  var body: some View {
    #if os(iOS)
    LinearGradient(colors: [Palette.background.opacity(0), Palette.background.opacity(0.68), Palette.background],
                   startPoint: .top, endPoint: .bottom)
      .padding(.top, -24).ignoresSafeArea(edges: .bottom)
      .allowsHitTesting(false)
    #else
    LinearGradient(colors: [Palette.background.opacity(0), Palette.background.opacity(0.92), Palette.background],
                   startPoint: .top, endPoint: .bottom)
      .padding(.top, -20).ignoresSafeArea(edges: .bottom)
      .allowsHitTesting(false)
    #endif
  }
}

#if os(iOS)
import BotroomDesign
import SwiftUI
import Textual

struct MessageTableStyle: StructuredText.TableStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .textual.tableCellSpacing(horizontal: 1, vertical: 4)
      .textual.blockSpacing(.fontScaled(top: 1.6, bottom: 1.6))
      .padding(1)
      .overlay { Rectangle().strokeBorder(Palette.border, lineWidth: 1).allowsHitTesting(false) }
  }
}
#endif

#if os(macOS)
import CoreGraphics

enum MacWindowMinimum {
  static let height: CGFloat = 600
  static let columnsWidth: CGFloat = 820
  static let panelWidth: CGFloat = 300
  static let panelOpenWidth: CGFloat = columnsWidth + panelWidth
}
#endif

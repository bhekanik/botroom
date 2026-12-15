import BotroomDesign
import SwiftUI

struct FacePillMaterial: ViewModifier {
  func body(content: Content) -> some View {
    content.botroomGlass(in: Capsule(), interactive: true)
  }
}

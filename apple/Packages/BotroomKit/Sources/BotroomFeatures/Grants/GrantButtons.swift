import BotroomCore
import BotroomDesign
import SwiftUI

struct GrantButtons: View {
  let yes: CardButton?
  let grant: CardButton?
  let no: CardButton
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    if CardLayout.isPhone {
      VStack(spacing: 8) {
        if let yes {
          yes
          if let grant, !typeSize.isAccessibilitySize { HStack(spacing: 8) { grant; no } } else { grant; no }
        } else {
          grant
          no
        }
      }
    } else {
      HStack(spacing: 8) { Spacer(); no; grant; yes }
    }
  }
}

struct OfferView: View {
  let offer: GrantOffer

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(offer.leaves).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("card.leaves")
      CardDisclosure(label: "Show what would leave") {
        Text(offer.preview).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
    }
  }
}

import BotroomCore
import SwiftUI

struct LinksInApp: ViewModifier {
  let opener: SearchOpener
  @Environment(\.openURL) private var openURL

  func body(content: Content) -> some View {
    content.environment(\.openURL, OpenURLAction { url in
      if let link = AppLink(url, at: opener.room.profile.address), opener.opensHere(link) { opener.open(link) } else { openURL(url) }
      return .handled
    })
  }
}

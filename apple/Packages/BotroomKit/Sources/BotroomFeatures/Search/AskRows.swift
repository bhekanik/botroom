import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct AskRow: View {
  let bot: RosterBot
  let message: String?
  let size: CGFloat

  var body: some View {
    HStack(spacing: 12) {
      RosterFace(bot: bot, size: size)
      Text(words).font(Typography.body).lineLimit(2).multilineTextAlignment(.leading)
      Spacer(minLength: 8)
      if message?.isEmpty == false { Image(systemName: "paperplane").foregroundStyle(Palette.muted).accessibilityHidden(true) }
    }
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier(message == nil ? "search.askPick.\(bot.id)" : "search.ask.\(bot.id)")
  }

  private var words: AttributedString {
    guard let message else { return AttributedString("Ask \(bot.name)…") }
    guard !message.isEmpty else {
      var line = AttributedString("Type what to ask \(bot.name)")
      line.foregroundColor = Palette.muted
      return line
    }
    var said = AttributedString(message)
    said.foregroundColor = Palette.muted
    return AttributedString("Ask \(bot.name): ") + said
  }
}

import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct GroupMentionMenu: View {
  let matches: [RosterBot]
  let active: Int
  let pick: (RosterBot) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(matches.enumerated()), id: \.element.id) { index, bot in
        Button { pick(bot) } label: {
          HStack(spacing: 10) {
            RosterFace(bot: bot, size: 22)
            Text(bot.name).font(Typography.body).foregroundStyle(Palette.foreground).lineLimit(1)
            Spacer(minLength: 0)
          }
          .padding(.horizontal, 10).frame(minHeight: rowHeight)
          .background(highlights && index == active ? Palette.accent : .clear, in: RoundedRectangle(cornerRadius: 8))
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("group.mention.\(bot.id)")
      }
    }
    .padding(6)
    .frame(maxWidth: 288, alignment: .leading)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, lineWidth: 1))
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Bots in this group")
  }

  private var highlights: Bool {
    #if os(macOS)
    true
    #else
    false
    #endif
  }

  private var rowHeight: CGFloat {
    #if os(macOS)
    32
    #else
    44
    #endif
  }
}

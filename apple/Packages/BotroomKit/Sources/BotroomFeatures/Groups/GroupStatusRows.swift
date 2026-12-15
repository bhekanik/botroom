import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct GroupStatusRows: View {
  let status: [GroupConversation.Status]
  let queued: [GroupConversation.Queued]
  let bots: [RosterBot]
  let review: (GroupConversation.Status) -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  private func bot(_ id: String) -> RosterBot { bots.first { $0.id == id } ?? RosterBot(id: id, name: "A bot") }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(status, id: \.chatId) { row in
        if row.state == "waiting" { waiting(row, bot(row.botId)) } else { working(row, bot(row.botId)) }
      }
      ForEach(Array(queued.enumerated()), id: \.offset) { _, row in
        Text("\(bot(row.botId).name) answers \(row.askerName ?? "someone") next")
          .font(Typography.caption).foregroundStyle(Palette.muted).padding(.leading, 28)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .frame(minHeight: 24)
  }

  private func working(_ row: GroupConversation.Status, _ bot: RosterBot) -> some View {
    HStack(spacing: 8) {
      RosterFace(bot: bot, size: 20)
      Text("\(bot.name) is \(row.state == "working" ? "working" : "thinking")\(row.askerName.map { " · for \($0)" } ?? "")")
        .font(Typography.caption).foregroundStyle(Palette.muted)
    }
    .accessibilityElement(children: .combine)
  }

  private func waiting(_ row: GroupConversation.Status, _ bot: RosterBot) -> some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10)) : AnyLayout(HStackLayout(spacing: 12))
    return layout {
      RosterFace(bot: bot, size: 20)
      VStack(alignment: .leading, spacing: 2) {
        Text(row.forYou ? "\(bot.name) needs you" : "\(bot.name) is waiting for \(row.askerName ?? "someone")")
          .font(Typography.body.weight(.medium)).foregroundStyle(Palette.foreground)
        Text(row.forYou ? "Review it in its thread. Only you see the details." : "Only \(row.askerName ?? "they") sees the details and decides.")
          .font(Typography.meta).foregroundStyle(Palette.muted)
      }
      .fixedSize(horizontal: false, vertical: true)
      if !typeSize.isAccessibilitySize { Spacer(minLength: 4) }
      if row.forYou {
        CardButton(label: "Review", kind: .primary, identifier: "group.review.\(row.botId)") { review(row) }.fixedSize()
      }
    }
    .padding(.horizontal, 14).padding(.vertical, 12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border, lineWidth: 1))
    .accessibilityElement(children: .contain)
  }
}

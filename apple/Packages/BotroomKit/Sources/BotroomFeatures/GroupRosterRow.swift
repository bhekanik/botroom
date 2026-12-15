import BotroomCore
import BotroomDesign
import SwiftUI

struct GroupRosterRow: View {
  let group: GroupSummary
  let bots: [RosterBot]
  let faceSize: CGFloat
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize
  private var waiting: RosterWaiting? { group.roster?.waiting }
  private var signal: RosterSignal? { group.roster?.signal ?? (group.unread > 0 ? .reply : nil) }
  private var line: String { waiting?.label ?? (group.archived ? "Tidied" : group.preview.isEmpty ? "No messages yet" : group.preview) }
  var body: some View {
    HStack(spacing: 0) {
      Color.clear
        .frame(width: RosterRow.dotSlot, height: 6)
        .overlay(alignment: .leading) { RosterSignalDot(signal: signal) }
      GroupFaces(group: group, bots: bots, size: faceSize)
        .padding(.trailing, 12)
      VStack(alignment: .leading, spacing: 5) {
        HStack(spacing: 6) {
          Text(group.title(botName: name)).font(ConversationAppearance.name.weight(group.unread > 0 || waiting != nil || signal != nil ? .semibold : .regular))
          if group.persistent {
            Image(systemName: "pin").font(.system(size: 11)).foregroundStyle(Palette.muted).accessibilityHidden(true)
          }
        }
        Text(WaitingWords.shown(line))
          .font(ConversationAppearance.preview)
          .fontWeight(WaitingWords.weight(waiting))
          .foregroundStyle(WaitingWords.color(waiting, signal: signal))
          .lineLimit(waiting == nil ? 1 : dynamicTypeSize.isAccessibilitySize ? nil : 2)
          .fixedSize(horizontal: false, vertical: true)
      }
      Spacer(minLength: 4)
    }
    .frame(minHeight: faceSize == 44 ? 64 : 48)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityLabel(Text(Self.spoken(group, title: group.title(botName: name), line: line)))
    .accessibilityIdentifier("roster.group.\(group.id)")
  }
  static func spoken(_ group: GroupSummary, title: String, line: String) -> String {
    [title, group.persistent ? "Kept" : nil, group.unread > 0 ? "Unread messages" : nil, line].compactMap { $0 }.joined(separator: ", ")
  }
  private func name(_ id: String) -> String { bots.first { $0.id == id }?.name ?? "A bot" }
}

struct GroupFaces: View {
  let group: GroupSummary
  let bots: [RosterBot]
  let size: CGFloat
  private var count: Int { group.bots.count + group.people.count }
  var body: some View {
    HStack(spacing: 4) {
      HStack(spacing: -size * 0.18) {
      ForEach(Array(group.bots.prefix(2)), id: \.self) { id in
        RosterFace(bot: bots.first { $0.id == id } ?? RosterBot(id: id, name: "A bot"), size: size * 0.6)
          .background(Palette.background, in: Circle())
      }
      if group.bots.count < 2 {
        Image(systemName: "person.crop.circle.fill")
          .resizable().scaledToFit().foregroundStyle(Palette.muted.opacity(0.6))
          .frame(width: size * 0.6, height: size * 0.6)
      }
      }
      if count > 2 { Text("+\(count - 2)").font(Typography.caption).foregroundStyle(Palette.muted) }
    }
    .frame(minWidth: size, minHeight: size)
    .accessibilityHidden(true)
  }
}

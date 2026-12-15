import BotroomCore
import BotroomDesign
import SwiftUI

struct GroupNotice: View {
  let group: GroupSummary
  let bots: [RosterBot]
  let changes: GroupChangeStore
  let connected: Bool
  @AppStorage private var hiddenOn: String
  @State private var acted = false

  init(group: GroupSummary, bots: [RosterBot], changes: GroupChangeStore, connected: Bool) {
    self.group = group
    self.bots = bots
    self.changes = changes
    self.connected = connected
    _hiddenOn = AppStorage(wrappedValue: "", "group.notice.\(group.id)")
  }

  private var today: String { Date.now.formatted(.iso8601.year().month().day()) }
  private var text: String? {
    if group.archived { return "This group was tidied. What mattered is in its bots’ memory." }
    guard hiddenOn != today else { return nil }
    if let problem = group.closeError { return problem }
    let bot = group.bots.count == 1 ? bots.first { $0.id == group.bots[0] }?.name : nil
    return group.closing.map { GroupWords.closing($0, bot: bot) }
  }

  var body: some View {
    if let text {
      VStack(alignment: .leading, spacing: 8) {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 12) { words(text); Spacer(minLength: 8); controls }
          VStack(alignment: .leading, spacing: 8) { words(text); HStack { Spacer(); controls } }
        }
        if acted, let problem = changes.problem {
          GroupChangeProblem(message: problem, fresh: changes.fresh, busy: changes.busy) { await changes.refresh() }
        }
      }
      .padding(.leading, 14).padding(.trailing, 8).padding(.vertical, 8)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.border) }
      .frame(maxWidth: 720).padding(.horizontal, 16).padding(.vertical, 8)
      .task(id: connected) { if connected, !changes.fresh { await changes.refresh() } }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("group.notice")
    }
  }

  private func words(_ text: String) -> some View {
    Label { Text(text).fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: "archivebox").foregroundStyle(Palette.muted) }
      .font(Typography.meta)
  }

  private var controls: some View {
    let busy = changes.sending == (group.archived ? .restore : .keep(true))
    return HStack(spacing: 4) {
      Button(busy ? (group.archived ? "Restoring…" : "Keeping…") : (group.archived ? "Restore" : "Keep it")) {
        acted = true
        Task { await changes.make(group.archived ? .restore : .keep(true)) }
      }
      .buttonStyle(GroupButtonStyle(prominent: true))
      .disabled(!connected || !changes.canChange)
      .accessibilityIdentifier(group.archived ? "group.restore" : "group.keepIt")
      if !group.archived {
        Button { hiddenOn = today } label: {
          Image(systemName: "xmark").font(.system(size: 12, weight: .medium)).foregroundStyle(Palette.muted).frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel("Dismiss until tomorrow")
      }
    }
    .fixedSize()
  }
}

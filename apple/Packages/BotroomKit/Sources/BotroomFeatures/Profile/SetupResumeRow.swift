import BotroomCore
import BotroomDesign
import SwiftUI

struct SetupResumeRow: View {
  let bot: RosterBot
  let name: String
  let room: RoomStore
  let close: () -> Void
  @State private var working = false
  @State private var problem: String?

  private var chatId: String? { room.chatIds[bot.id] }
  private var store: DecisionCardStore? { chatId.map { room.cards(chatId: $0) } }

  var body: some View {
    Group {
      if let store, let card = store.setup, case .setup(let ask) = card.content, ask.isUnfinished {
        Button { Task { await resume(store, card) } } label: {
          ProfileRow(label: SetupWords.finish(name, available: ask.isAvailable), help: SetupWords.rowHelp(ask), problem: problem) {
            Text(ask.isAvailable ? "Start" : "Resume").font(Typography.meta).foregroundStyle(Palette.muted)
          }
        }
        .buttonStyle(.plain)
        .disabled(working || store.held || store.activity(for: card.id).busy != nil)
        .accessibilityIdentifier("profile.setup")
      }
    }
    .task(id: chatId) { await store?.refresh() }
  }

  private func resume(_ store: DecisionCardStore, _ card: DecisionCard) async {
    working = true
    problem = nil
    let resumed = await store.resumeSetup()
    working = false
    guard resumed else {
      problem = store.activity(for: card.id).notice?.text(for: store.setup ?? card) ?? CardNotice.failed.text(for: card)
      return
    }
    #if os(iOS)
    close()
    #endif
    room.arrive(botId: bot.id, at: .card(SetupAsk.cardId))
  }
}

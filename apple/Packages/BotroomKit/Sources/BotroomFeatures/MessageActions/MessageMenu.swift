#if os(macOS)
import BotroomCore
import BotroomDesign
import SwiftUI

struct MessageMenu {
  let context: MessageActionContext
  let interactions: MessageInteractionStore
  let reader: ReplyReader
  let copies: MessageCopyFeedback
  let reply: (TranscriptMessage) -> Void
  let details: (TranscriptMessage) -> Void
  let moreEmoji: (MessageReference) -> Void

  fileprivate func message(_ id: String?) -> TranscriptMessage? {
    id.flatMap { id in context.conversation.window?.messages.first { $0.id == id } }
  }
}

struct MessageMenuCommands: Commands {
  @FocusedValue(\.messageMenu) private var menu: MessageMenu?

  var body: some Commands {
    CommandMenu("Message") {
      let availability = menu?.context.availability
      let reply = menu?.message(availability?.latestReply)
      let own = menu?.message(availability?.latestOwn)
      Section("Latest reply") {
        button(Copy.copyMessage, "doc.on.doc", reply) { menu, message in menu.copies.copy(message) }
        let readState = reply.flatMap { menu?.reader.state($0) } ?? .idle
        button(ReplyReader.label(readState), ReplyReader.symbol(readState), reply) { $0.reader.toggle($1) }
          .disabled(menu?.reader.blocked() == true)
          .keyboardShortcut("r", modifiers: [.command, .shift])
        button("Reply", "arrowshape.turn.up.left", reply?.reference == nil ? nil : reply) { $0.reply($1) }
        if let menu, let target = reply?.reference {
          MessageReactionMenu(target: target, store: menu.interactions) { menu.moreEmoji(target) }
        } else {
          Button("React", systemImage: "face.smiling") {}.disabled(true)
        }
        action(.regenerate, reply)
        button(Copy.howDone, "list.bullet.rectangle", reply) { $0.details($1) }
        action(.saveMemory, reply)
        action(.saveToLibrary, reply)
        action(.copyLink, reply)
        action(.regenerateWithModel, reply)
      }
      Section("Your latest message") { action(.edit, own) }
    }
  }

  private func button(_ label: String, _ symbol: String, _ message: TranscriptMessage?, run: @escaping (MessageMenu, TranscriptMessage) -> Void) -> some View {
    Button(label, systemImage: symbol) { if let menu, let message { run(menu, message) } }.disabled(menu == nil || message == nil)
  }

  @ViewBuilder private func action(_ action: MessageAction, _ message: TranscriptMessage?) -> some View {
    let offered = message.map { menu?.context.availability.offers(action, on: $0) == true } ?? false
    let item = message.flatMap { menu?.context.item(action, $0) }
    Button(MessageActionItem.label(action), systemImage: MessageActionItem.symbol(action)) { item?.run() }
      .disabled(!offered || item?.enabled != true)
  }
}

private struct MessageMenuKey: FocusedValueKey { typealias Value = MessageMenu }

extension FocusedValues {
  var messageMenu: MessageMenu? {
    get { self[MessageMenuKey.self] }
    set { self[MessageMenuKey.self] = newValue }
  }
}
#endif

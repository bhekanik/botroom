import BotroomCore
import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

struct MessageActionItem: Identifiable {
  let action: MessageAction
  let enabled: Bool
  let run: () -> Void

  var id: MessageAction { action }
  var label: String { Self.label(action) }
  var symbol: String { Self.symbol(action) }
  var inRow: Bool { action == .regenerate || action == .edit }

  static func label(_ action: MessageAction) -> String {
    switch action {
    case .regenerate: "Regenerate"
    case .edit: "Edit and resend"
    case .saveMemory: "Save as memory"
    case .saveToLibrary: "Save to Library"
    case .copyLink: "Copy link to message"
    case .regenerateWithModel: "Regenerate with another model…"
    }
  }
  static func symbol(_ action: MessageAction) -> String {
    switch action {
    case .regenerate: "arrow.counterclockwise"
    case .edit: "pencil"
    case .saveMemory: "bookmark"
    case .saveToLibrary: "doc.badge.plus"
    case .copyLink: "link"
    case .regenerateWithModel: "arrow.trianglehead.2.counterclockwise"
    }
  }
}

@MainActor @Observable
final class MessageActionDesk {
  var editing: TranscriptMessage?
  var remembering: TranscriptMessage?
  var choosingModel: TranscriptMessage?
  var viewing: CardSourceSelection?
  var notice: MessageActionNotice?
  var opening: ProfileTab?
  var covered: Bool { editing != nil || remembering != nil || choosingModel != nil || viewing != nil }

  func clear() {
    editing = nil
    remembering = nil
    choosingModel = nil
    viewing = nil
    notice = nil
    opening = nil
  }
}

struct MessageActionNotice: Equatable, Identifiable {
  struct Follow: Equatable {
    let label: String
    let tab: ProfileTab
  }
  let id = UUID()
  let text: String
  var follow: Follow?
  var retry: TranscriptMessage?
  var undoModel = false
}

struct MessageActionContext {
  let bot: RosterBot
  let chatId: String
  let room: RoomStore
  let conversation: ConversationStore
  let composer: ComposerStore
  let saves: ReplySaveStore
  let models: ModelsSnapshot?
  let availability: MessageActionAvailability
  let desk: MessageActionDesk

  init(bot: RosterBot, chatId: String, room: RoomStore, conversation: ConversationStore, composer: ComposerStore, working: Bool, desk: MessageActionDesk, threadContext: ConversationContext? = nil) {
    self.bot = bot
    self.chatId = chatId
    self.room = room
    self.conversation = conversation
    self.composer = composer
    self.desk = desk
    saves = room.replySaves(botId: bot.id, chatId: chatId)
    let context = composer.thread == nil ? room.conversationContext(forBot: bot.id) : threadContext
    models = context?.models
    availability = MessageActionAvailability(
      messages: conversation.window?.messages ?? [], chat: room.runChats.first { $0.id == chatId }, retry: context?.retry, access: context?.access, working: working,
      hasOtherModels: context?.models?.otherEntries(than: context?.models?.chats[chatId]?.effective).isEmpty == false,
      connected: room.isStreaming, replacing: composer.replyRetry.busy || composer.replyRetry.awaitingRun || composer.replyRetry.pending != nil,
      saving: saves.savingToLibrary)
  }

  var otherModels: [ModelEntry] { models?.otherEntries(than: models?.chats[chatId]?.effective) ?? [] }

  func items(for message: TranscriptMessage) -> [MessageActionItem] {
    MessageAction.allCases.filter { availability.offers($0, on: message) }.map { item($0, message) }
  }

  func item(_ action: MessageAction, _ message: TranscriptMessage) -> MessageActionItem {
    MessageActionItem(action: action, enabled: availability.enables(action)) {
      switch action {
      case .regenerate: regenerate(message)
      case .regenerateWithModel: desk.choosingModel = message
      case .edit: desk.editing = message
      case .saveMemory: desk.remembering = message
      case .saveToLibrary: saveToLibrary(message)
      case .copyLink: copyLink(message)
      }
    }
  }

  func regenerate(_ message: TranscriptMessage, model: ModelRef? = nil) {
    Task {
      await composer.replyRetry.regenerate(message, model: model)
      await room.read()
    }
  }

  func retry(_ cut: CutReply) {
    Task {
      await composer.replyRetry.retry(cut)
      await room.read()
    }
  }

  func saveToLibrary(_ message: TranscriptMessage) {
    if let output = message.output {
      Task { await readCard(message, output) { card in Task { await save(message, card: card) } } }
    } else {
      Task { await save(message) }
    }
  }

  private func save(_ message: TranscriptMessage, card: CardSource? = nil) async {
    let outcome = if let card { await saves.saveToLibrary(message, card: card) } else { await saves.saveToLibrary(message) }
    switch outcome {
    case .saved(let name): show(MessageActionNotice(text: "Saved \(name) to the Library", follow: .init(label: "Open", tab: .library)))
    case .libraryFull(let words): show(MessageActionNotice(text: words, follow: .init(label: "Open Library", tab: .library)))
    case .alreadyRemembered(let words): show(MessageActionNotice(text: words, follow: .init(label: "Open Memory", tab: .memory)))
    case .failed(let words): show(MessageActionNotice(text: "Couldn’t save to the Library. \(words)", retry: message))
    case .dropped: break
    }
  }

  func readCard(_ message: TranscriptMessage, _ output: TranscriptOutput, _ then: (CardSource) -> Void) async {
    switch await room.botProfiles.outputs.cardSource(chatId: chatId, entryId: message.entryId, callId: output.callId) {
    case .value(let source): then(source)
    case .failed(let words): show(MessageActionNotice(text: words))
    case .dropped: break
    }
  }

  func copyHTML(_ html: String) {
    if MessagePasteboard.copy(html) { show(MessageActionNotice(text: "HTML copied")) }
  }

  func makePage(_ output: TranscriptOutput) {
    Task { await room.botProfiles.library(forBot: bot.id).makePage(chatId: chatId, callId: output.callId) }
  }

  func remembered() {
    show(MessageActionNotice(text: "Saved to \(bot.name)’s memory", follow: .init(label: "Open", tab: .memory)))
  }

  func copyLink(_ message: TranscriptMessage) {
    let receipts = conversation.receipts + (conversation.attention?.received ?? [])
    if MessagePasteboard.copy(MessageLink.url(room.profile.address, botId: bot.id, chatId: chatId,
                                              receivedId: MessageLink.receivedId(of: message, in: receipts))) {
      show(MessageActionNotice(text: "Link copied"))
    }
  }

  private func show(_ notice: MessageActionNotice) {
    desk.notice = notice
    AccessibilityNotification.Announcement(notice.text).post()
  }
}

enum MessagePasteboard {
  @discardableResult static func copy(_ text: String) -> Bool {
    #if os(macOS)
    NSPasteboard.general.clearContents()
    return NSPasteboard.general.setString(text, forType: .string)
    #else
    UIPasteboard.general.string = text
    return true
    #endif
  }
}

struct MessageActionButtons: View {
  let items: [MessageActionItem]

  var body: some View {
    ForEach(items) { item in
      Button(item.label, systemImage: item.symbol, action: item.run)
        .disabled(!item.enabled)
        .accessibilityIdentifier("message.\(item.action.rawValue)")
    }
  }
}

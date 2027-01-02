import Foundation

public struct RosterWaiting: Codable, Hashable, Sendable {
  public let label: String
  public let count: Int
  public let chatId: String
  public let card: String?

  public init(label: String, count: Int, chatId: String, card: String? = nil) {
    self.label = label
    self.count = count
    self.chatId = chatId
    self.card = card
  }
}

public struct GroupRoster: Codable, Hashable, Sendable {
  public let signal: RosterSignal?
  public let waiting: RosterWaiting?

  public init(signal: RosterSignal? = nil, waiting: RosterWaiting? = nil) {
    self.signal = signal
    self.waiting = waiting
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    signal = (try? values.decodeIfPresent(String.self, forKey: .signal)).flatMap { $0 }.flatMap(RosterSignal.init(rawValue:))
    waiting = (try? values.decodeIfPresent(RosterWaiting.self, forKey: .waiting)).flatMap { $0 }
  }
}

public struct WaitingThread: Identifiable, Equatable, Sendable {
  public let botId: String
  public let chatId: String
  public let failure: String?
  public let row: String?
  public var id: String { chatId }

  public init(botId: String, chatId: String, failure: String? = nil, row: String? = nil) {
    self.botId = botId
    self.chatId = chatId
    self.failure = failure
    self.row = row
  }
}

extension GroupRoomStore {
  public func openWaiting(_ id: String) {
    guard fresh, let card = summaries.first(where: { $0.id == id })?.roster?.waiting?.card else { return }
    conversation(for: id)?.land(on: card)
  }
}

extension RoomStore {
  public func openPreview(botId: String) {
    waitingThread = nil
    guard let conversation = conversation(forBot: botId), !conversation.landsOnTarget, !conversation.isOpen else { return }
    opensAtLatestWhenUnread(conversation)
  }

  public func openWaiting(botId: String, explicit: Bool = false) -> WaitingThread? {
    guard hasFreshSnapshot, let bot = bots.first(where: { $0.id == botId }) else { return nil }
    let waiting = bot.roster?.waiting
    if let waiting, waiting.chatId != chatIds[botId] {
      return WaitingThread(botId: botId, chatId: waiting.chatId, failure: bot.roster?.signal == .failure ? waiting.label : nil)
    }
    guard let conversation = conversation(forBot: botId), explicit || (!conversation.landsOnTarget && !conversation.isOpen) else { return nil }
    if let anchor = waiting?.card.flatMap(ConversationAnchor.init(card:)) {
      arrive(botId: botId, at: anchor)
    } else {
      opensAtLatestWhenUnread(conversation)
    }
    return nil
  }

  public func opensAtLatestWhenUnread(_ conversation: ConversationStore) {
    guard !conversation.isOpen, attention.snapshot?.firstUnreadReply(chatId: conversation.chatId) != nil else { return }
    conversation.forgetReadingPlace()
    conversation.prepareUnreadVisit()
  }
}

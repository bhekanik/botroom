import Foundation

public enum ConversationAnchor: Hashable, Sendable {
  case journal(String)
  case card(String)
  case received(Int)
  case entry(String)
  case latest

  public init?(search anchor: String) {
    guard anchor.hasPrefix("entry-"), anchor.count > "entry-".count else { return nil }
    self = .journal(String(anchor.dropFirst("entry-".count)))
  }

  public init?(card target: String) {
    if target.isEmpty { return nil }
    if target == "work-status" {
      self = .latest
    } else if target.hasPrefix("received-") {
      guard let id = Int(target.dropFirst("received-".count)) else { return nil }
      self = .received(id)
    } else if target.hasPrefix("message-") {
      self = .entry(String(target.dropFirst("message-".count)))
    } else {
      self = .card(target)
    }
  }

  var settledCard: String? {
    guard case .journal(let id) = self else { return nil }
    for (prefix, card) in [("decision-policy-", "policy-"), ("decision-native-", "approval-")] where id.hasPrefix(prefix) {
      return card + id.dropFirst(prefix.count)
    }
    return nil
  }
}

extension RoomStore {
  public func arrive(botId: String, at anchor: ConversationAnchor) {
    if case .card(let target) = anchor {
      switch NeedsPlace(target: target) {
      case .appConnections:
        appConnectionsAsked &+= 1
        return
      case .models:
        modelsAsked &+= 1
        return
      case .conversation, nil: break
      }
    }
    guard let chatId = chatIds[botId], let conversation = conversation(forBot: botId) else { return }
    conversation.expect(anchor, cards: cards(chatId: chatId))
  }
}

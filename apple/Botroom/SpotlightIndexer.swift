import BotroomCore
import CoreSpotlight
import Foundation
import UniformTypeIdentifiers

@MainActor
final class SpotlightIndexer {
  static let shared = SpotlightIndexer()

  private let botDomain = "xyz.planetaryescape.Botroom.bots"
  private let waitingDomain = "xyz.planetaryescape.Botroom.waiting"
  private var lastDigest: String?

  private init() {}

  func index(snapshot: BotroomSharedSnapshot) {
    let digest = makeDigest(snapshot)
    guard digest != lastDigest else { return }
    lastDigest = digest

    let index = CSSearchableIndex.default()
    guard snapshot.signedIn else {
      index.deleteSearchableItems(withDomainIdentifiers: [botDomain, waitingDomain])
      return
    }

    let botItems = snapshot.bots.map { bot -> CSSearchableItem in
      let attrs = CSSearchableItemAttributeSet(contentType: .content)
      attrs.title = bot.name
      attrs.contentDescription = bot.preview ?? bot.statusLabel ?? "Botroom bot"
      attrs.keywords = ["Botroom", bot.name, bot.pinned ? "pinned" : "bot"]
      return CSSearchableItem(
        uniqueIdentifier: "bot:\(bot.id)",
        domainIdentifier: botDomain,
        attributeSet: attrs
      )
    }

    let waitingItems = snapshot.waiting.map { item -> CSSearchableItem in
      let attrs = CSSearchableItemAttributeSet(contentType: .content)
      attrs.title = "\(item.botName) needs you"
      attrs.contentDescription = item.body
      attrs.keywords = ["Botroom", "needs you", "waiting", item.botName]
      let cardSegment = item.cardId ?? ""
      return CSSearchableItem(
        uniqueIdentifier: "card:\(item.botId):\(item.chatId):\(cardSegment)",
        domainIdentifier: waitingDomain,
        attributeSet: attrs
      )
    }

    let botsDomainId = botDomain
    let waitingDomainId = waitingDomain
    index.deleteSearchableItems(withDomainIdentifiers: [botsDomainId, waitingDomainId]) { _ in
      let all = botItems + waitingItems
      guard !all.isEmpty else { return }
      index.indexSearchableItems(all)
    }
  }

  static func deepLink(forUniqueIdentifier identifier: String) -> DeepLink? {
    if identifier.hasPrefix("bot:") {
      let botId = String(identifier.dropFirst(4))
      return botId.isEmpty ? nil : .bot(botId: botId)
    }
    if identifier.hasPrefix("card:") {
      let parts = identifier.dropFirst(5).split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
      guard parts.count >= 2, !parts[0].isEmpty, !parts[1].isEmpty else { return nil }
      let card = parts.count >= 3 && !parts[2].isEmpty ? parts[2] : nil
      return .conversation(botId: parts[0], chatId: parts[1], card: card)
    }
    return nil
  }

  private func makeDigest(_ snapshot: BotroomSharedSnapshot) -> String {
    let bots = snapshot.bots.map { "\($0.id):\($0.name):\($0.preview ?? ""):\($0.statusLabel ?? "")" }.joined(separator: "|")
    let waiting = snapshot.waiting.map { "\($0.id):\($0.botName):\($0.body)" }.joined(separator: "|")
    return "\(snapshot.signedIn)#\(bots)#\(waiting)"
  }
}

import Foundation

public struct WaitingItem: Identifiable, Hashable, Sendable {
  public enum Section: String, CaseIterable, Hashable, Sendable {
    case waiting = "Waiting on you", failures = "Didn’t finish", results = "Results you haven’t seen"
  }
  public let id: String
  public let section: Section
  public let botId: String?
  public let chatId: String?
  public let title: String
  public var detail: String
  public var at: Double?
  public var anchor: String
  public var asks: Int
  public var groupId: String? = nil

  public var dismissalTarget: String? {
    guard section == .waiting, let chatId else { return nil }
    if anchor.hasPrefix("reconnect-") { return anchor }
    guard groupId != nil, id.hasPrefix(chatId + ":escalation-") else { return nil }
    return String(id.dropFirst(chatId.count + 1))
  }

  public static func asks(_ bot: String, in group: String) -> String { "\(bot) asks you in \(group)" }

  public func age(now: Date = .now) -> String? {
    guard let at else { return nil }
    let seconds = max(0, now.timeIntervalSince1970 - at / 1000)
    switch seconds {
    case ..<60: return "Just now"
    case ..<3600: return "\(Int(seconds / 60))m ago"
    case ..<86_400: return "\(Int(seconds / 3600))h ago"
    default: return "\(Int(seconds / 86_400))d ago"
    }
  }
}

public struct AttentionSnapshot: Equatable, Sendable {
  struct UnreadReply: Equatable, Sendable {
    let id: Int?
    let target: String
    let place: String
    let messageKey: String?
  }

  public let items: [WaitingItem]
  public let resultsThrough: Int?
  public private(set) var context: String?
  public let waitingBots: Set<String>
  public let activeCards: Set<String>
  public let unreadChats: Set<String>
  private let unreadReplies: [String: [UnreadReply]]
  private let unreadReplyCount: [String: Int]

  init(items: [WaitingItem], resultsThrough: Int? = nil, context: String? = nil, waitingBots: Set<String> = [],
       activeCards: Set<String> = [], unreadChats: Set<String> = [],
       unreadReplies: [String: [UnreadReply]] = [:], unreadReplyCount: [String: Int] = [:]) {
    self.items = items
    self.resultsThrough = resultsThrough
    self.context = context
    self.waitingBots = waitingBots
    self.activeCards = activeCards
    self.unreadChats = unreadChats
    self.unreadReplies = unreadReplies
    self.unreadReplyCount = unreadReplyCount
  }

  func firstUnreadReply(chatId: String) -> String? {
    unreadReplies[chatId]?.first?.target ?? items.first { $0.section == .results && $0.chatId == chatId }?.anchor
  }

  func unreadPreview(chatId: String, receipts: [TranscriptReceipt]) -> (replies: [TranscriptReceipt], count: Int)? {
    guard let replies = unreadReplies[chatId], let first = replies.first, let count = unreadReplyCount[chatId] else { return nil }
    let mapped = replies.compactMap { reply -> TranscriptReceipt? in
      guard let id = reply.id else { return nil }
      if let key = reply.messageKey, TranscriptReceipt.message(key) != nil {
        return TranscriptReceipt(id: id, messageKey: key)
      }
      return receipts.first { $0.id == id }
    }
    guard !mapped.isEmpty, mapped.first?.id == first.id else { return nil }
    return (mapped, count)
  }

  func markingReceiptsRead(chatId: String, eventIds: Set<Int>) -> AttentionSnapshot {
    guard !eventIds.isEmpty else { return self }
    var nextReplies = unreadReplies
    var nextCounts = unreadReplyCount
    var nextItems = items
    if let existing = nextReplies[chatId] {
      let remaining = existing.filter { reply in
        guard let id = reply.id else { return true }
        return !eventIds.contains(id)
      }
      let removed = existing.count - remaining.count
      guard removed > 0 else { return self }
      if remaining.isEmpty {
        nextReplies.removeValue(forKey: chatId)
        nextCounts.removeValue(forKey: chatId)
        nextItems.removeAll { $0.section == .results && $0.chatId == chatId }
      } else {
        nextReplies[chatId] = remaining
        let count = max(remaining.count, (nextCounts[chatId] ?? existing.count) - removed)
        nextCounts[chatId] = count
        let first = remaining[0]
        if let index = nextItems.firstIndex(where: { $0.section == .results && $0.chatId == chatId }) {
          let row = nextItems[index]
          let description = count == 1 ? "New reply" : "\(count) new replies"
          nextItems[index] = WaitingItem(id: "\(chatId):\(first.target)", section: .results, botId: row.botId, chatId: row.chatId,
                                         title: row.title, detail: "\(description)\(first.place)", at: row.at, anchor: first.target,
                                         asks: row.asks, groupId: row.groupId)
        }
      }
    } else {
      let targets = Set(eventIds.map { "received-\($0)" })
      let before = nextItems.count
      nextItems.removeAll { $0.section == .results && $0.chatId == chatId && targets.contains($0.anchor) }
      guard nextItems.count != before else { return self }
    }
    let nextThrough: Int?
    if nextItems.contains(where: { $0.section == .results }) {
      let remainingIDs = nextReplies.values.flatMap { $0 }.compactMap(\.id)
      nextThrough = remainingIDs.max() ?? resultsThrough
    } else {
      nextThrough = nil
    }
    return AttentionSnapshot(items: nextItems, resultsThrough: nextThrough, context: context, waitingBots: waitingBots,
                             activeCards: activeCards, unreadChats: Set(nextReplies.keys),
                             unreadReplies: nextReplies, unreadReplyCount: nextCounts)
  }

  func failedJobs(chatId: String) -> [String] {
    items.filter { $0.section == .failures && $0.chatId == chatId }.map { String($0.id.dropFirst(chatId.count + 1)) }.filter { $0.hasPrefix("job-") }
  }

  static func decode(state: Data, attention: Data) -> AttentionSnapshot? {
    guard let state = try? JSONDecoder().decode(Envelope<State>.self, from: state).data,
          let attention = try? JSONDecoder().decode(Envelope<Attention>.self, from: attention).data else { return nil }
    var rows: [WaitingItem] = []
    var seen = Set<String>()
    var groupedRows: [String: [WaitingItem.Section: Int]] = [:]
    var unreadReplies: [String: [UnreadReply]] = [:]
    var unreadReplyCount: [String: Int] = [:]
    var through: Int?
    var waitingBots = Set<String>()
    var activeCards = Set<String>()
    for item in attention.items {
      guard let chat = state.chats.first(where: { $0.id == item.chatId }),
            let bot = state.bots.first(where: { $0.id == chat.botId }),
            seen.insert("\(chat.id):\(item.target)").inserted else { continue }
      if item.kind == "result", let id = item.eventId, id >= 1, id <= 9_007_199_254_740_991, id.rounded() == id { through = max(through ?? 0, Int(id)) }
      if item.kind == "input" || item.kind == "escalation" {
        waitingBots.insert(bot.id)
        activeCards.insert(item.target)
        if let reply = item.reply { activeCards.insert(reply) }
        activeCards.insert(card(item.target))
      }
      if item.kind == "escalation" {
        guard let groupId = item.groupId, let reply = item.reply else { continue }
        rows.append(.init(id: "\(chat.id):\(item.target)", section: .waiting, botId: bot.id, chatId: chat.id, title: bot.name,
                          detail: WaitingItem.asks(bot.name, in: chat.title.flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled group"),
                          at: item.at.flatMap { $0.isFinite && abs($0) <= 8.64e15 ? $0 : nil }, anchor: reply, asks: 1, groupId: groupId))
        continue
      }
      let section: WaitingItem.Section
      switch item.kind {
      case "input": section = .waiting
      case "failure": section = .failures
      case "result": section = .results
      default: continue
      }
      let place = chat.title.flatMap { $0.isEmpty || $0 == bot.name ? nil : " · \($0)" } ?? ""
      let at = item.at.flatMap { $0.isFinite && abs($0) <= 8.64e15 ? $0 : nil }
      if section == .results {
        unreadReplies[chat.id, default: []].append(UnreadReply(id: replyEventId(item), target: card(item.target), place: place, messageKey: item.messageKey))
      }
      if !item.target.hasPrefix("reconnect-"), section == .waiting || section == .results,
         let index = groupedRows[chat.id]?[section] {
        if section == .waiting {
          rows[index].asks += 1
          let oldest = attention.items.filter { $0.chatId == chat.id && $0.kind == "input" && !$0.target.hasPrefix("reconnect-") }.min { ($0.at ?? .infinity) < ($1.at ?? .infinity) }
          if let oldest {
            rows[index].anchor = card(oldest.target)
            rows[index].detail = "\(need(oldest))\(place) · \(rows[index].asks - 1) more after this"
          }
        }
        if let at { rows[index].at = max(rows[index].at ?? at, at) }
        continue
      }
      let description: String
      switch section {
      case .waiting: description = need(item)
      case .failures:
        if !item.target.hasPrefix("job-"), let activity = bot.activity, activity.state == "failed", activity.chatId == chat.id, let label = activity.label, !label.isEmpty {
          rows.append(.init(id: "\(chat.id):\(item.target)", section: section, botId: bot.id, chatId: chat.id, title: bot.name, detail: label, at: at, anchor: card(item.target), asks: 0))
          continue
        }
        description = item.target.hasPrefix("job-") ? "A computer task didn’t finish" : "Couldn’t finish"
      case .results:
        let count = max(1, attention.chats.first { $0.chatId == chat.id }?.replies ?? 1)
        unreadReplyCount[chat.id] = count
        description = count == 1 ? "New reply" : "\(count) new replies"
      }
      if !item.target.hasPrefix("reconnect-") { groupedRows[chat.id, default: [:]][section] = rows.count }
      rows.append(.init(id: "\(chat.id):\(item.target)", section: section, botId: bot.id, chatId: chat.id,
        title: bot.name, detail: "\(description)\(place)", at: at, anchor: card(item.target), asks: section == .waiting ? 1 : 0))
    }
    rows.sort { ($0.at ?? -.infinity) > ($1.at ?? -.infinity) }
    return .init(items: rows, resultsThrough: through, context: attention.context, waitingBots: waitingBots,
                 activeCards: activeCards, unreadChats: Set(unreadReplies.keys),
                 unreadReplies: unreadReplies, unreadReplyCount: unreadReplyCount)
  }

  private static func replyEventId(_ item: Item) -> Int? {
    if let id = item.eventId, id >= 1, id <= 9_007_199_254_740_991, id.rounded() == id { return Int(id) }
    if item.target.hasPrefix("received-"), let id = Int(item.target.dropFirst("received-".count)), id >= 1 { return id }
    return nil
  }

  private static func card(_ target: String) -> String {
    target.hasPrefix("job-") ? "work-status" : target.hasPrefix("setup-") ? "setup" : target
  }

  private static func need(_ item: Item) -> String {
    if item.target.hasPrefix("policy-"), let crossing = item.crossing, !crossing.isEmpty { return crossing }
    let trimmed = item.body?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if item.target.hasPrefix("constraint-"), !trimmed.isEmpty { return "Proposed rule: “\(trimmed)”" }
    let base = NeedsPlace.words[NeedsPlace.kind(of: item.target)] ?? "Needs you"
    if !trimmed.isEmpty { return "\(base): \(trimmed)" }
    return base
  }

  private struct Envelope<Body: Decodable>: Decodable { let data: Body }
  private struct State: Decodable { let bots: [Bot]; let chats: [Chat] }
  private struct Activity: Decodable { let state: String; let label: String?; let chatId: String? }
  private struct Bot: Decodable {
    let id: String; let name: String; let activity: Activity?
    enum CodingKeys: String, CodingKey { case id, name, activity }
    init(from decoder: Decoder) throws {
      let values = try decoder.container(keyedBy: CodingKeys.self)
      id = try values.decode(String.self, forKey: .id)
      name = try values.decode(String.self, forKey: .name)
      activity = (try? values.decodeIfPresent(Activity.self, forKey: .activity)).flatMap { $0 }
    }
  }
  private struct Chat: Decodable { let id: String; let botId: String; let title: String? }
  private struct Attention: Decodable { let context: String; let items: [Item]; let chats: [ChatCount] }
  private struct ChatCount: Decodable { let chatId: String; let replies: Int }
  private struct Item: Decodable { let chatId: String; let kind: String; let target: String; let at: Double?; let crossing: String?; let body: String?; let eventId: Double?; let messageKey: String?; let groupId: String?; let reply: String? }
}

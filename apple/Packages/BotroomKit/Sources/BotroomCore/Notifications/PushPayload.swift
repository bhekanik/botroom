import Foundation

public enum DeepLink: Hashable, Sendable {
  case home
  case bot(botId: String)
  case conversation(botId: String, chatId: String, card: String?)
  case group(id: String, entry: String?)

  public var botId: String? {
    switch self {
    case .home, .group: nil
    case .bot(let botId), .conversation(let botId, _, _): botId
    }
  }

  public var chatId: String? {
    if case .conversation(_, let chatId, _) = self { return chatId }
    return nil
  }

  public static func parse(_ path: String?) -> DeepLink {
    guard let path, path.hasPrefix("/b/") || path.hasPrefix("/g/"), let parts = URLComponents(string: path), parts.host == nil, parts.scheme == nil else { return .home }
    let segments = parts.path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    let items = parts.queryItems ?? []
    guard items.allSatisfy({ $0.name == "card" }), items.count <= 1 else { return .home }
    let card = items.first?.value
    if let card, !isSafeId(card) { return .home }
    switch segments.count {
    case 3 where segments[1] == "g" && segments[2] != "new" && isSafeId(segments[2]):
      return .group(id: segments[2], entry: card)
    case 3 where segments[1] == "b" && isSafeId(segments[2]) && card == nil:
      return .bot(botId: segments[2])
    case 5 where segments[1] == "b" && segments[3] == "c" && isSafeId(segments[2]) && isSafeId(segments[4]):
      return .conversation(botId: segments[2], chatId: segments[4], card: card)
    default:
      return .home
    }
  }

  static func isSafeId(_ value: String) -> Bool {
    !value.isEmpty && value.count <= 200 && value.unicodeScalars.allSatisfy { allowed.contains($0) }
  }

  private static let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.:")
}

public struct PushPayload: Equatable, Sendable {
  public enum Kind: String, Sendable { case input, escalation, result, test, badge, clear, unknown }

  public let kind: Kind
  public let botId: String?
  public let botName: String?
  public let chatId: String?
  public let groupId: String?
  public let tag: String?
  public let url: String?
  public let cardId: String?
  public let entryId: String?
  public let body: String?
  public let expiresAt: Date?
  public let options: [String]
  public let imageUrl: URL?
  public let clearedTags: [String]
  public let clearedCardIds: [String]
  public let clearedChatIds: [String]

  public init(
    kind: Kind,
    botId: String? = nil,
    botName: String? = nil,
    chatId: String? = nil,
    groupId: String? = nil,
    tag: String? = nil,
    url: String? = nil,
    cardId: String? = nil,
    entryId: String? = nil,
    body: String? = nil,
    expiresAt: Date? = nil,
    options: [String] = [],
    imageUrl: URL? = nil,
    clearedTags: [String] = [],
    clearedCardIds: [String] = [],
    clearedChatIds: [String] = []
  ) {
    self.kind = kind
    self.botId = botId
    self.botName = botName
    self.chatId = chatId
    self.groupId = groupId
    self.tag = tag
    self.url = url
    self.cardId = cardId
    self.entryId = entryId
    self.body = body
    self.expiresAt = expiresAt
    self.options = options
    self.imageUrl = imageUrl
    self.clearedTags = clearedTags
    self.clearedCardIds = clearedCardIds
    self.clearedChatIds = clearedChatIds
  }

  public init(userInfo: [AnyHashable: Any]) {
    let aps = userInfo["aps"] as? [String: Any]
    let version = userInfo["v"] as? Int
    let rawKind = userInfo["kind"] as? String
    if rawKind == nil, version == nil, aps?["alert"] == nil, aps?["badge"] != nil {
      self.init(kind: .badge)
      return
    }
    let kind = version == 1 ? rawKind.flatMap(Kind.init(rawValue:)) ?? .unknown : .unknown
    let expiresAt: Date? = (userInfo["expiresAt"] as? NSNumber).flatMap { number in
      let ms = number.doubleValue
      guard ms.isFinite, ms > 0, abs(ms) <= 8.64e15 else { return nil }
      return Date(timeIntervalSince1970: ms / 1000)
    }
    let alertBody = (aps?["alert"] as? [String: Any])?["body"] as? String
    let imageUrl: URL? = (userInfo["imageUrl"] as? String).flatMap { raw in
      guard raw.count <= 512, let url = URL(string: raw), url.scheme?.lowercased() == "https", url.host != nil else { return nil }
      return url
    }
    let options = (userInfo["options"] as? [String] ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    self.init(
      kind: kind,
      botId: userInfo["botId"] as? String,
      botName: userInfo["botName"] as? String,
      chatId: userInfo["chatId"] as? String,
      groupId: userInfo["groupId"] as? String,
      tag: userInfo["tag"] as? String,
      url: userInfo["url"] as? String,
      cardId: userInfo["cardId"] as? String,
      entryId: userInfo["entryId"] as? String,
      body: (userInfo["body"] as? String) ?? alertBody,
      expiresAt: expiresAt,
      options: Array(options.prefix(3)),
      imageUrl: imageUrl,
      clearedTags: userInfo["clearedTags"] as? [String] ?? [],
      clearedCardIds: userInfo["clearedCardIds"] as? [String] ?? [],
      clearedChatIds: userInfo["clearedChatIds"] as? [String] ?? []
    )
  }

  public var resolvedChatId: String? {
    chatId ?? link.chatId
  }

  public var link: DeepLink {
    kind == .unknown || kind == .test || kind == .badge || kind == .clear ? .home : DeepLink.parse(url)
  }

  public var approvalId: String? {
    guard kind == .input, let cardId, cardId.hasPrefix("approval-") else { return nil }
    let id = String(cardId.dropFirst("approval-".count))
    return DeepLink.isSafeId(id) ? id : nil
  }

  public var isNeedsYou: Bool { kind == .input || kind == .escalation }

  public func isExpired(now: Date = .now) -> Bool {
    guard let expiresAt else { return false }
    return expiresAt <= now
  }

  public func matchesClear(tags: Set<String>, cardIds: Set<String>, chatIds: Set<String>) -> Bool {
    if let cardId, cardIds.contains(cardId) { return true }
    if kind == .result, let resolved = resolvedChatId, chatIds.contains(resolved) { return true }
    if kind == .result, let tag, tags.contains(tag), cardIds.isEmpty, chatIds.isEmpty { return true }
    if cardIds.isEmpty && chatIds.isEmpty, let tag, tags.contains(tag) { return true }
    return false
  }

  public static func staleIdentifiers(
    delivered: [(identifier: String, payload: PushPayload)],
    activeCards: Set<String>?,
    unreadChats: Set<String>?,
    waitingBots: Set<String>,
    visibleChatId: String? = nil,
    visibleBotId: String? = nil,
    now: Date = .now
  ) -> [String] {
    delivered.compactMap { entry in
      let payload = entry.payload
      if payload.isExpired(now: now) { return entry.identifier }
      if payload.isNeedsYou {
        if let activeCards, let cardId = payload.cardId {
          return activeCards.contains(cardId) ? nil : entry.identifier
        }
        if let botId = payload.botId, !waitingBots.contains(botId) {
          return entry.identifier
        }
        return nil
      }
      if payload.kind == .result {
        if let chatId = payload.resolvedChatId {
          if let visibleChatId, chatId == visibleChatId { return entry.identifier }
          if let unreadChats, !unreadChats.contains(chatId) { return entry.identifier }
        } else if let botId = payload.botId, let visibleBotId, botId == visibleBotId {
          return entry.identifier
        }
        return nil
      }
      return nil
    }
  }
}

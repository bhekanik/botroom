import Foundation

public struct AboutYouEntry: Decodable, Equatable, Identifiable, Sendable {
  public struct Earlier: Decodable, Equatable, Sendable {
    public let text: String
    public let changedAt: Double
  }

  public let id: String
  public let text: String
  public let category: String
  public let pinned: Bool
  public let origin: String
  public let botId: String?
  public let chatId: String?
  public let created: Double
  public let revision: Int
  public let quote: String?
  public let earlier: [Earlier]
}

public struct AboutYouSnapshot: Equatable, Sendable {
  public let enabled: Bool
  public let categories: [String]
  public let sensitiveCategories: [String]
  public let textLimit: Int
  public let entries: [AboutYouEntry]
  public let names: WorkspaceNames

  init(_ page: AboutYouPage, names: WorkspaceNames) {
    enabled = page.enabled
    categories = page.categories
    sensitiveCategories = page.sensitiveCategories
    textLimit = page.limits.text
    entries = page.entries
    self.names = names
  }

  public var categoryChoices: [String] { categories.isEmpty ? ["other"] : categories }

  public var groups: [AboutYouGroup] {
    let order = categories.isEmpty ? AboutYouWords.categories.map(\.id) : categories
    let known = Set(order)
    let stray = entries.filter { !known.contains($0.category) }
    var groups = order.map { category in
      AboutYouGroup(category: category, entries: entries.filter { $0.category == category } + (category == "other" ? stray : []))
    }
    if !stray.isEmpty, !known.contains("other") { groups.append(AboutYouGroup(category: "other", entries: stray)) }
    return groups.filter { !$0.entries.isEmpty }
  }

  public func botName(_ entry: AboutYouEntry) -> String? { entry.botId.flatMap { names.bots[$0] } }

  public func chat(_ entry: AboutYouEntry) -> (botId: String, chatId: String)? {
    guard let botId = entry.botId, names.bots[botId] != nil, let chatId = entry.chatId, names.chats[chatId] != nil else { return nil }
    return (botId, chatId)
  }
}

public struct AboutYouGroup: Equatable, Identifiable, Sendable {
  public let category: String
  public let entries: [AboutYouEntry]
  public var id: String { category }
}

struct AboutYouPage: Decodable, Sendable {
  struct Limits: Decodable, Sendable { let text: Int }
  struct Envelope: Decodable { let data: AboutYouPage }
  let enabled: Bool
  let categories: [String]
  let sensitiveCategories: [String]
  let limits: Limits
  let entries: [AboutYouEntry]

  static func decode(_ body: Data) -> AboutYouPage? { (try? JSONDecoder().decode(Envelope.self, from: body))?.data }
}

import Foundation

public struct GroupDirectory: Equatable, Sendable {
  public let groups: [GroupSummary]
  public let bots: [RosterBot]
  public var choices = GroupChoices()
}

public struct GroupSummary: Codable, Equatable, Sendable, Identifiable {
  public struct Person: Codable, Equatable, Sendable {
    public let key: String
    public let name: String?
    public let you: Bool
  }
  public struct Closing: Codable, Equatable, Sendable {
    public let at: Double
    public let reason: String
  }
  public let id: String
  public let name: String
  public let archived: Bool
  public let persistent: Bool
  public let revision: Int
  public let people: [Person]
  public let bots: [String]
  public let preview: String
  public let unread: Int
  public let created: Double
  public let lastActivity: Double
  public let closing: Closing?
  public let closeError: String?
  public var mine: Bool? = nil
  public var roster: GroupRoster? = nil
  public var lastMessageId: Int? = nil
  public var botReplyAt: Double? = nil

  public func title(botName: (String) -> String) -> String {
    if !name.isEmpty { return name }
    let names = people.filter { !$0.you }.map { $0.name ?? "Someone" } + bots.map(botName)
    return names.isEmpty ? "Untitled group" : names.joined(separator: ", ")
  }
}

public struct GroupConversationItem: Codable, Equatable, Sendable, Identifiable {
  public enum Kind: String, Codable, Sendable { case person, bot, system }
  public struct Failure: Codable, Equatable, Sendable { public let kind: String; public let text: String }
  public let id: String
  public let kind: Kind
  public let at: Double
  public let body: String
  public let author: String?
  public let authorName: String?
  public let you: Bool
  public let addressed: [String]
  public let botId: String?
  public let chatId: String?
  public let failed: String?
  public let failure: Failure?
  public var replyTo: QuotedMessage? = nil
  public var runId: String? = nil
  public var windowed: Bool? = nil
  public var waitingOn: [String]? = nil
}

public struct GroupConversation: Codable, Equatable, Sendable {
  public struct Header: Codable, Equatable, Sendable { public let id: String; public let name: String; public let revision: Int }
  public struct Window: Codable, Equatable, Sendable {
    public let start: Int
    public let total: Int
    public let firstId: String?
    public let lastId: String?
    public let hasEarlier: Bool
    public let hasLater: Bool
  }
  public struct Status: Codable, Equatable, Sendable {
    public let botId: String
    public let chatId: String
    public let state: String
    public let target: String?
    public let askerName: String?
    public let forYou: Bool
  }
  public struct Queued: Codable, Equatable, Sendable { public let botId: String; public let askerName: String? }
  public struct Retry: Codable, Equatable, Sendable {
    public struct Model: Codable, Equatable, Sendable { public let provider: String; public let id: String }
    public let botId: String
    public let chatId: String
    public let runId: String
    public let canRetry: Bool
    public let failedModels: [Model]
  }
  public let group: Header
  public let entryIds: [String]
  public let items: [GroupConversationItem]
  public let window: Window?
  public let status: [Status]
  public let queued: [Queued]
  public let retry: [Retry]
  public let readThrough: Int
  public let unknownKinds: [String]
}

public enum GroupTranscriptCursor: Equatable, Sendable { case tail, before(String), after(String), entry(String) }

public struct GroupPostReceipt: Codable, Equatable, Sendable {
  public let id: Int
  public let addressed: [String]
}

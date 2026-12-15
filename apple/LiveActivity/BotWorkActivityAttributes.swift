#if canImport(ActivityKit) && os(iOS)
import ActivityKit
import Foundation

public nonisolated struct BotWorkActivityAttributes: ActivityAttributes, Sendable {
  public nonisolated struct ContentState: Codable, Hashable, Sendable {
    public nonisolated enum Phase: String, Codable, Hashable, Sendable {
      case working
      case needsYou
      case done
      case failed
    }

    public var phase: Phase
    public var statusText: String
    public var startedAt: Date

    public init(phase: Phase, statusText: String, startedAt: Date) {
      self.phase = phase
      self.statusText = statusText
      self.startedAt = startedAt
    }
  }

  public var botId: String
  public var botName: String
  public var chatId: String

  public init(botId: String, botName: String, chatId: String) {
    self.botId = botId
    self.botName = botName
    self.chatId = chatId
  }
}
#endif

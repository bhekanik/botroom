#if canImport(ActivityKit) && os(iOS)
import ActivityKit
import Foundation

public nonisolated struct CallActivityAttributes: ActivityAttributes, Sendable {
  public nonisolated struct ContentState: Codable, Hashable, Sendable {
    public nonisolated enum Phase: String, Codable, Hashable, Sendable {
      case connecting
      case live
      case muted
    }

    public var phase: Phase
    public var startedAt: Date
    public var triggerLabel: String?

    public init(phase: Phase, startedAt: Date, triggerLabel: String? = nil) {
      self.phase = phase
      self.startedAt = startedAt
      self.triggerLabel = triggerLabel
    }
  }

  public var botName: String

  public init(botName: String) {
    self.botName = botName
  }
}
#endif

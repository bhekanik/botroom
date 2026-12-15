#if canImport(ActivityKit) && os(iOS)
import ActivityKit
import Foundation

public nonisolated struct RecordingActivityAttributes: ActivityAttributes, Sendable {
  public nonisolated struct ContentState: Codable, Hashable, Sendable {
    public var startedAt: Date
    public var botName: String

    public init(startedAt: Date, botName: String) {
      self.startedAt = startedAt
      self.botName = botName
    }
  }

  public init() {}
}
#endif

import Foundation

public struct Delivery: Equatable, Identifiable, Sendable {
  public enum Source: String, Sendable {
    case wake, schedule, helper, delegate

    public var word: String {
      switch self {
      case .wake: "Work check"
      case .schedule: "Schedule"
      case .helper: "Helper"
      case .delegate: "Teammate"
      }
    }

    var fallback: String {
      switch self {
      case .wake: "A work item"
      case .schedule: "A scheduled task"
      case .helper: "A helper’s report"
      case .delegate: "A teammate’s task"
      }
    }
  }

  public static let shown = 10

  public let id: String
  public let source: Source
  public let ending: DeliveryEnding
  let botId: String
  let subject: String?

  public var title: String {
    guard let subject, !subject.isEmpty else { return source.fallback }
    let held = source == .schedule ? subject.firstMatch(of: #/^Run the "(.+?)" routine you had in /#).map { String($0.1) } ?? subject : subject
    return held.isEmpty ? source.fallback : held
  }

  public var failed: Bool { ending.outcome != "accepted" }

  public func line(now: Date = .now) -> String { "\(source.word) · \(ending.words(now: now))" }

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), let botId = JSON.string(row["botId"]), JSON.string(row["chatId"]) != nil,
          let source = JSON.string(row["source"]).flatMap(Source.init(rawValue:)),
          let outcome = JSON.string(row["outcome"]), ["accepted", "not_accepted", "unknown"].contains(outcome),
          let at = JSON.date(row["at"]) else { return nil }
    self.id = id
    self.botId = botId
    self.source = source
    subject = JSON.string(row["subject"])
    ending = DeliveryEnding(outcome: outcome, reasonCode: JSON.string(row["reasonCode"]), failure: JSON.string(row["failure"]),
                            provider: JSON.string(row["provider"]), at: at)
  }
}

import Foundation

public struct SavedAboutYou: Equatable, Identifiable, Sendable {
  public let id: String
  public let text: String
  public let created: Date?
  public let revision: Int
  public let removed: Bool
  public let forgotten: Bool

  public var verb: String { forgotten ? "Forgotten from About you" : removed ? "Removed from About you" : "Remembered about you" }
  public var rest: String { forgotten ? ": your bots can’t save it again" : ": \(text)" }
  public var action: String? { forgotten ? nil : removed ? "Restore" : "Undo" }

  static func decode(_ value: Any?) -> [SavedAboutYou] {
    JSON.objects((value as? [String: Any])?["saved"]).compactMap { row in
      guard let id = JSON.string(row["id"]), let text = row["text"] as? String, let revision = JSON.count(row["revision"]) else { return nil }
      return SavedAboutYou(id: id, text: text, created: JSON.date(row["created"]), revision: revision,
                           removed: row["removed"] as? Bool == true, forgotten: row["forgotten"] as? Bool == true)
    }
  }
}

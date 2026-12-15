import Foundation

public struct ReadingRecord: Equatable, Sendable {
  public let id: String
  let reason: String
  let generation: Int
  let coveredCount: Int
  let keptEntryId: String
  let rawSummary: String?
  let openWork: Int
  let keptEntries: Int?
  let trigger: String?
  let quality: String?
  let auditReason: String?
  let coveredFrom: Date?
  let coveredTo: Date?

  public static let lostDetail = "The summary did not pass Botroom’s own check, so some detail may be missing from it. Your open work, rules and the exact dates and amounts were taken from Botroom’s records and are still carried."

  public var degraded: Bool { quality == "degraded" }

  public var why: String? {
    switch trigger ?? reason {
    case "budget", "threshold": "The conversation was nearly full."
    case "overflow": "The model ran out of room."
    case "warm_cache": "The conversation was getting long and quiet, so it was condensed while that was cheap."
    case "manual": "You asked to condense it."
    default: nil
    }
  }

  public var summary: String? {
    let text = (rawSummary ?? "").replacing(/^[^<]*<summary>\s*/, with: "").replacing(/\s*<\/summary>\s*$/, with: "")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    return text.isEmpty ? nil : text
  }

  public var longSummary: Bool { summary.map { $0.utf16.count > 200 || $0.split(separator: "\n", omittingEmptySubsequences: false).count > 3 } ?? false }

  public func covered(in zone: TimeZone) -> String {
    let count = Self.messages(coveredCount)
    guard let coveredFrom, let coveredTo else { return "\(count)." }
    var style = Date.FormatStyle(timeZone: zone).weekday(.abbreviated).day().month(.abbreviated)
    style.timeZone = zone
    let first = coveredFrom.formatted(style), last = coveredTo.formatted(style)
    return "\(count), from \(first == last ? first : "\(first) to \(last)")."
  }

  public var kept: String? {
    var parts: [String] = []
    if let keptEntries, keptEntries > 0 { parts.append("The latest \(Self.messages(keptEntries)), word for word.") }
    if openWork > 0 { parts.append("\(openWork) open \(openWork == 1 ? "item" : "items") carried with \(openWork == 1 ? "its" : "their") name.") }
    return parts.isEmpty ? nil : parts.joined(separator: " ")
  }

  public func technical(_ window: ContextWindow?) -> String {
    var lines = ["compaction       \(id)", "generation       \(generation)", "reason           \(reason)",
                 "covered entries  \(coveredCount)", "kept from entry  \(keptEntryId)"]
    if let quality { lines.append("summary quality  \(quality)\(auditReason.map { ": \($0)" } ?? "")") }
    if let window {
      lines.append("context window   \(Self.tokens(window.contextWindow))")
      if let last = window.lastInputTokens { lines.append("last input       \(Self.tokens(last))") }
      lines.append("condense at      \(Self.tokens(window.compactAt))")
    }
    return lines.joined(separator: "\n")
  }

  public struct ContextWindow: Equatable, Sendable {
    let contextWindow: Int
    let lastInputTokens: Int?
    let compactAt: Int
  }

  private static func messages(_ count: Int) -> String { "\(count) \(count == 1 ? "message" : "messages")" }
  private static func tokens(_ count: Int) -> String { "\(count.formatted(.number.locale(Locale(identifier: "en")))) tokens" }

  static func recorded(in rows: Any?) -> ReadingRecord? {
    guard let row = JSON.objects(rows).first(where: { $0["status"] as? String == "recorded" }), let id = JSON.string(row["id"]) else { return nil }
    let audit = row["audit"] as? [String: Any]
    let span = audit?["coveredAt"] as? [String: Any]
    return ReadingRecord(
      id: id, reason: JSON.string(row["reason"]) ?? "", generation: JSON.count(row["generation"]) ?? 0, coveredCount: JSON.count(row["coveredCount"]) ?? 0,
      keptEntryId: JSON.string(row["keptEntryId"]) ?? JSON.count(row["keptEntryId"]).map(String.init) ?? "", rawSummary: row["summary"] as? String,
      openWork: JSON.count((row["pinned"] as? [String: Any])?["openWork"]) ?? 0, keptEntries: JSON.count(audit?["keptEntries"]),
      trigger: JSON.string(audit?["trigger"]), quality: JSON.string(audit?["quality"]), auditReason: JSON.string(audit?["reason"]),
      coveredFrom: JSON.date(span?["from"]), coveredTo: JSON.date(span?["to"]))
  }
}

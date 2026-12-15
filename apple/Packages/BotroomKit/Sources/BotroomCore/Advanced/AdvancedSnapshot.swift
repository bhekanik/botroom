import Foundation
import Observation

public struct ActivityEntry: Equatable, Identifiable, Sendable {
  public let id: String
  public let words: String
  public let when: String
  let logged: String
}

public struct AdvancedSnapshot: Equatable, Sendable {
  public let activity: [ActivityEntry]
  public var log: String { activity.map(\.logged).joined(separator: "\n") }

  static let limit = 60

  static func decode(_ body: Data, now: Date = .now) -> AdvancedSnapshot? {
    guard let data = PanelAccess.data(body), data["bots"] is [Any] else { return nil }
    let names = Dictionary(JSON.objects(data["bots"]).compactMap { row in JSON.string(row["id"]).flatMap { id in JSON.string(row["name"]).map { (id, $0) } } }, uniquingKeysWith: { first, _ in first })
    let chats = Dictionary(JSON.objects(data["chats"]).compactMap { row in JSON.string(row["id"]).flatMap { id in JSON.string(row["botId"]).map { (id, $0) } } }, uniquingKeysWith: { first, _ in first })
    let rows = JSON.objects(data["activity"]).prefix(limit).enumerated().compactMap { index, row -> ActivityEntry? in
      guard let kind = row["kind"] as? String, let text = row["text"] as? String else { return nil }
      let date = self.date(row["created"])
      let bot = JSON.string(row["chatId"]).flatMap { chats[$0] }.flatMap { names[$0] }
      let age = date.map { LibraryFile.age($0, now: now) }
      return ActivityEntry(id: JSON.number(row["id"]).map { String(Int($0)) } ?? JSON.string(row["id"]) ?? "row-\(index)", words: ActivityWords.sentence(kind: kind, text: text, bot: bot),
                           when: age.map { $0 == "now" ? "Just now" : "\($0) ago" } ?? "",
                           logged: "\(date.map { $0.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)) } ?? "—")  \(kind)  \(text)")
    }
    return AdvancedSnapshot(activity: rows)
  }

  private static func date(_ value: Any?) -> Date? {
    if let date = JSON.date(value) { return date }
    guard let text = value as? String else { return nil }
    if let number = Double(text) { return JSON.date(NSNumber(value: number)) }
    return (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ?? (try? Date(text, strategy: .iso8601))
  }
}

enum ActivityWords {
  static func sentence(kind: String, text: String, bot: String?) -> String {
    switch kind {
    case "tool":
      if let match = text.wholeMatch(of: /(.+?) → message_bot → (.+)/) { return "\(match.1) messaged \(match.2)" }
      if let match = text.wholeMatch(of: /(.+) → ([a-z_]+)/) { return "\(match.1) \(did[String(match.2)] ?? "used a tool")" }
    case "error":
      if let match = text.wholeMatch(of: /Run [a-z_]+: ([a-z_]+)/) {
        let reply = bot.map { "A reply from \($0)" } ?? "A reply"
        return reasons[String(match.1)].map { "\(reply) failed: \($0)" } ?? "\(reply) didn’t finish"
      }
    case "bot":
      if let match = text.wholeMatch(of: /Created (.+)/) { return "\(match.1) was created" }
    default: break
    }
    return text
  }

  private static let reasons = [
    "model_error": "the model returned an error", "interrupted": "it was interrupted", "cancelled": "it was cancelled", "timeout": "it ran out of time",
    "deadline": "it ran out of time", "aborted": "it was stopped",
  ]

  private static let did = [
    "attachment_place": "copied an attachment to its computer", "save_to_library": "saved a file to your Library", "message_bot": "messaged a teammate",
    "ask_user": "asked you a question", "request_credential": "asked you for a credential", "list_secrets": "checked which saved secrets it may use",
    "list_bots": "looked up its teammates", "create_bot": "created a bot", "native_agent": "worked on your computer", "computer_run": "ran a command on a computer",
    "worker_command": "ran a command on a computer", "computer_inventory": "looked for a computer to use", "job_status": "checked on a computer task",
    "workspace_file": "worked with your files", "ms_todo": "read Microsoft To Do", "datetime": "checked the date and time", "calculate": "did a calculation",
    "convert_currency": "converted a currency amount", "weather": "checked the weather", "show_html": "showed a card", "publish_page": "made a page",
    "page_list": "listed its pages", "remember": "saved a note", "knowledge_search": "searched its notes", "knowledge_read": "read a note",
    "knowledge_source": "looked up a source", "set_responsibility": "updated its job", "change_setting": "changed a setting", "propose_setting": "asked to change a setting",
    "app_status": "checked Botroom’s settings", "set_model": "changed its model", "set_bots_model": "changed every bot’s model", "rename_self": "renamed itself", "propose_schedule": "proposed a schedule",
    "propose_skill": "drafted a skill", "propose_permission": "asked for a permission", "propose_access": "asked for access",
    "request_workspace_timezone": "asked you for the workspace timezone", "skill_load": "used a skill", "skill_file": "read a skill’s file",
    "list_models": "looked up the models it can use", "cloud_acquire": "started a cloud computer", "cloud_action": "used a cloud computer", "cloud_release": "paused a cloud computer",
  ]
}

public struct ApprovalNumbers: Equatable, Sendable {
  public struct Row: Equatable, Identifiable, Sendable {
    public let label: String
    public let help: String
    public var id: String { label }
  }

  public static let empty = "Not enough decisions yet."
  public let days: Int
  public let rows: [Row]
  public let notes: [String]

  static func decode(_ body: Data) -> ApprovalNumbers? {
    struct Window: Decodable { let days: Int }
    struct Cards: Decodable { let cards: Int; let markedReplies: Int; let rate: Double?; let target: Double }
    struct Approval: Decodable { let kind: String; let allowed: Int; let denied: Int; let rate: Double? }
    struct Reversed: Decodable { let count: Int; let reversedDenials: Int; let revokedGrants: Int; let decided: Int; let rate: Double?; let target: Double }
    struct Dwell: Decodable { let measured: Int; let medianMs: Double?; let underFloor: Int; let shareUnderFloor: Double?; let floorMs: Double; let withoutDwell: Int }
    struct Repeats: Decodable { let count: Int; let shown: Int; let cardIds: [String] }
    struct Metrics: Decodable {
      let window: Window; let cardsPerMarkedReply: Cards; let approval: [Approval]; let falsePositives: Reversed; let dwell: Dwell; let repeatAsks: Repeats; let notes: [String]
    }
    struct Wire: Decodable { let metrics: Metrics }
    guard let metrics = ServiceEnvelope<Wire>.decode(body)?.metrics else { return nil }
    let (cards, approval, reversed, dwell, repeats) = (metrics.cardsPerMarkedReply, metrics.approval, metrics.falsePositives, metrics.dwell, metrics.repeatAsks)
    let decided = approval.reduce(0) { $0 + $1.allowed + $1.denied }
    guard cards.markedReplies > 0 || decided > 0 || repeats.shown > 0 else { return ApprovalNumbers(days: metrics.window.days, rows: [], notes: []) }
    let kinds = ["shell": "Commands", "connector": "Connectors", "command": "Tools", "agent": "Coding agents", "file": "Files"]
    let decisions = approval.map { "\(kinds[$0.kind] ?? $0.kind): \($0.allowed) of \(count($0.allowed + $0.denied, "decided card")) allowed (\(percent($0.rate)))" }.joined(separator: ". ")
    var dwellWords = empty
    if dwell.measured > 0, let median = dwell.medianMs {
      let without = dwell.withoutDwell > 0 ? " \(count(dwell.withoutDwell, "card")) decided without a time." : ""
      dwellWords = "Median \(seconds(median)) before deciding. \(dwell.underFloor) of \(count(dwell.measured, "card")) decided in under \(seconds(dwell.floorMs)) (\(percent(dwell.shareUnderFloor))).\(without) Target: most cards read for at least \(seconds(dwell.floorMs))."
    }
    let repeated = repeats.count > 0 ? " \(repeats.count == 1 ? "Card" : "Cards"): \(repeats.cardIds.joined(separator: ", "))." : ""
    return ApprovalNumbers(days: metrics.window.days, rows: [
      Row(label: "Cards per marked reply", help: cards.markedReplies > 0
        ? "\(count(cards.cards, "card")) in \(count(cards.markedReplies, "marked reply", "marked replies")) (\(percent(cards.rate))). Target: under \(percent(cards.target))." : empty),
      Row(label: "Approval rate", help: decided > 0 ? "\(decisions). No target." : empty),
      Row(label: "False positives", help: reversed.decided > 0
        ? "\(reversed.count) of \(count(reversed.decided, "decided card")) reversed (\(percent(reversed.rate))): \(count(reversed.reversedDenials, "denial")) allowed again within a day, \(count(reversed.revokedGrants, "grant")) revoked within 24 hours. Target: under \(percent(reversed.target))." : empty),
      Row(label: "Time on a card", help: dwellWords),
      Row(label: "Repeat asks", help: repeats.shown > 0
        ? "\(repeats.count) of \(count(repeats.shown, "card")) asked again for something a grant already covered. Target: 0.\(repeated)" : empty),
    ], notes: metrics.notes)
  }

  private static func count(_ n: Int, _ one: String, _ many: String? = nil) -> String { "\(n) \(n == 1 ? one : many ?? one + "s")" }
  private static func percent(_ rate: Double?) -> String { "\(Int(((rate ?? 0) * 100).rounded()))%" }
  private static func seconds(_ ms: Double) -> String {
    let value = ms >= 10_000 ? (ms / 1000).rounded() : (ms / 100).rounded() / 10
    return "\(value.formatted(.number.locale(Locale(identifier: "en")).precision(.fractionLength(0...1)))) seconds"
  }
}

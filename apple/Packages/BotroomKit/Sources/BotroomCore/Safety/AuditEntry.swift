import Foundation

public struct AuditEntry: Equatable, Identifiable, Sendable {
  public enum Kind: String, CaseIterable, Sendable {
    case commands, network, pages, rules, secrets, computers, standing

    public var label: String {
      switch self {
      case .commands: "Commands"
      case .network: "Reads and sends"
      case .pages: "Pages"
      case .rules: "Rules and grants"
      case .secrets: "Keys and passwords"
      case .computers: "Computers"
      case .standing: "Done on its own"
      }
    }
  }

  public let id: String
  public let kind: Kind
  public let at: Date?
  public let botId: String?
  public var botName: String?
  public let text: String
  public var outcome: String?
  public var exact: String?
  public var note: String?
  public var raw: [String] = []
  public var undoId: String?
}

public enum AuditWindow: String, CaseIterable, Sendable {
  case all, day, week, month

  public var label: String {
    switch self {
    case .all: "Any time"
    case .day: "Today"
    case .week: "Last 7 days"
    case .month: "Last 30 days"
    }
  }

  func includes(_ at: Date?, now: Date) -> Bool {
    let days: Double
    switch self {
    case .all: return true
    case .day: days = 1
    case .week: days = 7
    case .month: days = 30
    }
    return at.map { $0 >= now.addingTimeInterval(-days * 86_400) } ?? false
  }
}

public struct AuditFilter: Equatable, Sendable {
  public static let shown = 100
  public var kind: AuditEntry.Kind?
  public var botId: String?
  public var window = AuditWindow.all

  public init() {}

  public func apply(_ entries: [AuditEntry], now: Date = .now) -> [AuditEntry] {
    Array(entries.lazy.filter { (kind == nil || $0.kind == kind) && (botId == nil || $0.botId == botId) && window.includes($0.at, now: now) }.prefix(Self.shown))
  }
}

extension AuditEntry {
  public static func all(ledger: TrustLedger?, workspace: SafetyWorkspace?, vault: VaultSnapshot?) -> [AuditEntry] {
    let names = workspace?.botNames ?? [:]
    let commands = ledger?.commandIds ?? []
    var entries = ledger?.audit ?? []
    entries += (workspace?.computerAudit ?? []).filter { !commands.contains($0.id) }.map(\.entry)
    entries += workspace?.policy?.audit ?? []
    entries += vault?.audit ?? []
    for index in entries.indices where entries[index].botName == nil { entries[index].botName = entries[index].botId.flatMap { names[$0] } }
    return entries.sorted { ($0.at ?? .distantPast) > ($1.at ?? .distantPast) }
  }

  public static func bots(_ entries: [AuditEntry]) -> [(id: String, name: String)] {
    var found: [(id: String, name: String)] = []
    for entry in entries {
      guard let id = entry.botId, !found.contains(where: { $0.id == id }) else { continue }
      found.append((id, entry.botName ?? "Unknown bot"))
    }
    return found
  }

  static func trust(_ data: [String: Any]) -> [AuditEntry] {
    let crossings = JSON.objects(data["audit"]).compactMap { row -> AuditEntry? in
      guard let id = JSON.count(row["id"]), let kind = JSON.string(row["kind"]), let text = JSON.string(row["text"]) else { return nil }
      var counts: [(String, Int)] = []
      for name in JSON.objects(row["sources"]).compactMap({ JSON.string($0["name"]) }) {
        if let index = counts.firstIndex(where: { $0.0 == name }) { counts[index].1 += 1 } else { counts.append((name, 1)) }
      }
      let read = counts.map { "\($0.0) \($0.1)" }.joined(separator: " · ")
      return AuditEntry(id: "\(kind):\(id)", kind: kind == "command" ? .commands : .network, at: JSON.date(row["createdAt"]), botId: JSON.string(row["botId"]),
                        botName: JSON.string(row["botName"]), text: text, outcome: outcome(JSON.string(row["decision"]) ?? ""), exact: JSON.string(row["command"]),
                        raw: [read.isEmpty ? nil : "Source: \(read)", JSON.string(row["capabilityId"]).map { "Allowed destination: \($0)" },
                              JSON.string(row["jobId"]).map { "Job: \($0)" }].compactMap { $0 })
    }
    let pages = JSON.objects(data["pageAudit"]).compactMap(page)
    let actions = JSON.objects(data["computerActions"]).compactMap { row -> AuditEntry? in
      guard let step = ComputerStep(row) else { return nil }
      return AuditEntry(id: "action:\(step.id)", kind: .computers, at: step.at, botId: JSON.string(row["botId"]), text: step.words, outcome: step.ending, exact: step.url,
                        raw: [JSON.string(row["jobId"]).map { "Job: \($0)" }, JSON.string(row["computerId"]).map { "Computer: \($0)" },
                              JSON.string(row["reason"]).map { "Reason: \($0)" }].compactMap { $0 })
    }
    let standing = JSON.objects(data["standing"]).compactMap { row -> AuditEntry? in
      guard let id = JSON.string(row["id"]), let words = JSON.string(row["words"]) else { return nil }
      let undone = JSON.date(row["undoneAt"]) != nil
      return AuditEntry(id: "standing:\(id)", kind: .standing, at: JSON.date(row["created"]), botId: JSON.string(row["botId"]), text: words,
                        outcome: undone ? "Undone" : nil, undoId: row["undoable"] as? Bool == true && !undone ? id : nil)
    }
    return crossings + pages + actions + standing
  }

  private static func page(_ row: [String: Any]) -> AuditEntry? {
    guard let id = JSON.count(row["id"]), let event = JSON.string(row["event"]) else { return nil }
    let at = JSON.count(row["version"]).map { " (version \($0))" } ?? ""
    let detail = JSON.string(row["detail"])
    let text: String
    switch event {
    case "publish": text = "Published a page\(at)\(detail.map { " · \($0)" } ?? "")"
    case "visibility": text = "Changed who can open a page · \(detail.map { PageVisibility(rawValue: $0)?.label ?? $0 } ?? "")"
    case "scripts_on": text = "Turned scripts on for a page\(at)"
    case "scripts_off": text = "Turned scripts off for a page\(at)"
    case "delete": text = "Deleted a page"
    case "expire": text = "A page expired"
    default: text = "Page \(event.replacingOccurrences(of: "_", with: " "))"
    }
    let who = ["bot": "the bot", "system": "Botroom"][JSON.string(row["actor"]) ?? ""] ?? "you"
    return AuditEntry(id: "page:\(id)", kind: .pages, at: JSON.date(row["createdAt"]), botId: JSON.string(row["botId"]), text: text,
                      outcome: event == "expire" ? "Expired" : nil, raw: ["Page: \(JSON.string(row["pageId"]) ?? "")", "Done by: \(who)"])
  }

  static func rules(_ rows: [[String: Any]]) -> [AuditEntry] {
    rows.compactMap { row in
      guard let id = JSON.count(row["id"]), let event = JSON.string(row["event"]) else { return nil }
      return AuditEntry(id: "rule:\(id)", kind: .rules, at: JSON.date(row["created"]), botId: nil,
                        text: ruleEvents[event] ?? event.replacingOccurrences(of: "_", with: " "),
                        raw: ["Revision #\(JSON.count(row["revision"]) ?? 0)", JSON.string(row["payload"])].compactMap { $0 })
    }
  }

  static func vault(_ rows: [[String: Any]]) -> [AuditEntry] {
    rows.compactMap { row in
      guard let id = JSON.count(row["id"]), let event = JSON.string(row["event"]), let name = JSON.string(row["name"]) else { return nil }
      let bot = JSON.string(row["botName"])
      let who = ["requested", "used"].contains(event) ? bot.map { " · \($0)" } ?? "" : ""
      return AuditEntry(id: "secret:\(id)", kind: .secrets, at: JSON.date(row["created"]), botId: JSON.string(row["botId"]), botName: bot,
                        text: "\(vaultEvents[event] ?? event) \(name)\(who)", note: JSON.string(row["detail"]))
    }
  }

  static func decided(_ decision: String) -> String { decisions[decision] ?? decision.replacingOccurrences(of: "_", with: " ") }

  private static func outcome(_ decision: String) -> String {
    switch decision {
    case "allowed", "approved", "applied": "Allowed"
    case "completed": "Finished"
    case "denied": "Denied"
    case "blocked": "Blocked"
    case "cancelled": "Cancelled"
    case "failed": "Failed"
    case "asked": "Asked"
    case "expired": "Expired"
    default: decided(decision)
    }
  }

  private static let decisions = [
    "allowed": "Ran without asking", "asked": "Asked you", "approved": "You allowed", "denied": "Denied", "expired": "Timed out, not run", "cancelled": "Stopped",
    "completed": "Finished", "failed": "Finished with an error", "needs_review": "Needs a look", "full": "Access set to Full access", "ask": "Access set to Ask every time",
    "off": "Access turned off", "sandbox_refused": "Bot computer’s browser started without its own sandbox",
    "image_recreated": "Bot computer started again from the host’s current image",
  ]
  private static let ruleEvents = [
    "rule_saved": "You saved a rule", "rule_revoked": "You removed a rule", "auto_review_changed": "You changed auto-review",
    "capability_revoked": "You revoked an allowed destination", "file_grant_revoked": "You revoked file access", "access_review_applied": "A computer’s access was reviewed",
    "connector_grants_scoped": "Botroom narrowed app grants", "trust_cutover": "Botroom moved old grants to Allowed",
  ]
  private static let vaultEvents = [
    "requested": "Asked for", "saved": "You saved", "replaced": "You replaced", "deleted": "You deleted", "scope_changed": "Bots changed for",
    "use_changed": "Where it can be used changed for", "used": "Used", "use_asked": "Held for approval",
  ]
}

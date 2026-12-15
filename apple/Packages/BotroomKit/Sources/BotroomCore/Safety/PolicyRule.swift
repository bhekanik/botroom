import Foundation

public struct PolicyRule: Equatable, Identifiable, Sendable {
  public let id: String
  public let scope: String
  public let botId: String?
  public let action: String
  public let decision: String
  public let workspaceId: String?
  public let path: String?
  public let pathPrefix: String?
  public let resource: String?
  public let program: String?
  public let command: String?
  public let hostPath: String?
  public let exact: Bool
  public let hosts: [String]?
  public let methods: [String]?
  public let isDescribed: Bool

  public var isCommand: Bool { action == "computer_run" }

  public var place: String {
    if isCommand { return commandPlace }
    let parts = [workspaceId, path ?? pathPrefix.map { "\($0)/…" }, resource].compactMap { $0 }
    return parts.isEmpty ? "Everywhere" : parts.joined(separator: " · ")
  }

  public var title: String { "\(RuleWords.decision(decision)) · \(RuleWords.action(action))" }
  public var summary: String { "\(RuleWords.action(action)) · \(RuleWords.decision(decision)) · \(place)" }

  private var commandPlace: String {
    var parts: [String] = []
    if let hosts {
      let methods = (methods ?? []).joined(separator: "/")
      parts.append("HTTPS \(methods.isEmpty ? "no read methods" : methods) · \(hosts.joined(separator: ", "))")
    }
    if let command { parts.append(exact ? "Exactly “\(command)”" : "Command starts with “\(command)”") }
    if let program { parts.append("Program \(program)") }
    if let hostPath { parts.append("In \(hostPath)") }
    return parts.isEmpty ? "Every command" : parts.joined(separator: " · ")
  }

  public func found(by words: String, botName: String?) -> Bool {
    let needle = words.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !needle.isEmpty else { return true }
    let held = [id, scope, botId, action, decision, workspaceId, path, pathPrefix, resource, program, command, hostPath, botName, title, place].compactMap { $0 } + (hosts ?? []) + (methods ?? [])
    return held.contains { $0.lowercased().contains(needle) }
  }
}

extension PolicyRule {
  private static let keys = ["scope", "botId", "action", "decision", "workspaceId", "path", "pathPrefix", "resource", "program", "command", "hostPath", "exact", "hosts", "methods", "account"]

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), let rule = row["rule"] as? [String: Any], let action = JSON.string(rule["action"]), let decision = JSON.string(rule["decision"]) else { return nil }
    func text(_ key: String) -> String? { JSON.string(rule[key]) }
    self.id = id
    self.action = action
    self.decision = decision
    scope = text("scope") ?? ""
    botId = text("botId")
    workspaceId = text("workspaceId")
    path = text("path")
    pathPrefix = text("pathPrefix")
    resource = text("resource")
    program = text("program")
    command = text("command")
    hostPath = text("hostPath")
    exact = rule["exact"] as? Bool ?? false
    hosts = rule["hosts"] as? [String]
    methods = rule["methods"] as? [String]
    isDescribed = TrustShape.only(rule, Self.keys) && ["global", "bot"].contains(text("scope") ?? "") && RuleWords.decisions.contains(decision)
      && Self.keys.filter { !["exact", "hosts", "methods"].contains($0) }.allSatisfy { rule[$0] == nil || rule[$0] is NSNull || text($0) != nil }
      && (rule["exact"] == nil || rule["exact"] is Bool) && (rule["hosts"] == nil || hosts != nil) && (rule["methods"] == nil || methods != nil)
  }
}

public struct PolicyAction: Equatable, Identifiable, Sendable {
  public let name: String
  public let standard: String
  public let fields: [String]
  public var id: String { name }
  public var label: String { "\(RuleWords.action(name)) · default \(RuleWords.decision(standard).lowercased())" }
}

public struct PolicySnapshot: Equatable, Sendable {
  public let revision: Int
  public let autoReview: Bool
  public let catalog: [PolicyAction]
  public let rules: [PolicyRule]
  public let unreadable: Int
  public let savedRuleId: String?
  let audit: [AuditEntry]

  public func action(_ name: String) -> PolicyAction? { catalog.first { $0.name == name } }

  init?(_ value: Any?) {
    guard let row = value as? [String: Any], let revision = JSON.count(row["revision"]) else { return nil }
    self.revision = revision
    autoReview = row["autoReview"] as? Bool != false
    let entries = (row["catalog"] as? [String: Any] ?? [:]).compactMap { name, value -> PolicyAction? in
      guard let entry = value as? [String: Any], let standard = JSON.string(entry["default"]) else { return nil }
      return PolicyAction(name: name, standard: standard, fields: JSON.strings(entry["fields"]))
    }
    catalog = entries.sorted { (RuleWords.order.firstIndex(of: $0.name) ?? .max, $0.name) < (RuleWords.order.firstIndex(of: $1.name) ?? .max, $1.name) }
    let listed = row["rules"] as? [Any] ?? []
    rules = listed.compactMap { ($0 as? [String: Any]).flatMap(PolicyRule.init) }
    unreadable = listed.count - rules.count
    savedRuleId = JSON.string(row["savedRuleId"])
    audit = AuditEntry.rules(JSON.objects(row["audit"]))
  }

  static func decode(_ body: Data) -> PolicySnapshot? {
    let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
    return PolicySnapshot(root?["data"])
  }
}

public struct RuleDraft: Equatable, Sendable {
  public enum Pattern: String, CaseIterable, Sendable {
    case command, program, hostPath

    public var label: String {
      switch self {
      case .command: "Command starts with"
      case .program: "Program"
      case .hostPath: "Folder"
      }
    }
    public var placeholder: String {
      switch self {
      case .command: "git push"
      case .program: "git"
      case .hostPath: "~/scratch"
      }
    }
    public var help: String {
      switch self {
      case .command: "The start of a command line, like “git push” or “gh pr create”."
      case .program: "One program name, like git, gh or curl."
      case .hostPath: "An absolute or ~/ folder. Allow rules need the command and every path inside it."
      }
    }
  }

  public enum PathMatch: String, CaseIterable, Sendable {
    case path, pathPrefix
    public var label: String { self == .path ? "Exactly this path" : "This folder and inside it" }
  }

  public var botId: String
  public var action = "file_write"
  public var decision = "ask"
  public var workspaceId = ""
  public var path = ""
  public var pathMatch = PathMatch.path
  public var resource = ""
  public var pattern = Pattern.command
  public var match = ""

  public init(botId: String = "", rule: PolicyRule? = nil) {
    self.botId = botId
    guard let rule else { return }
    if botId.isEmpty { self.botId = rule.botId ?? "" }
    action = rule.action
    decision = rule.decision
    workspaceId = rule.workspaceId ?? ""
    path = rule.path ?? rule.pathPrefix ?? ""
    pathMatch = rule.pathPrefix == nil ? .path : .pathPrefix
    resource = rule.resource ?? ""
  }

  public var runsCommands: Bool { action == "computer_run" }
  public var decisions: [String] { runsCommands ? RuleWords.decisions.filter { $0 != "deny" } : RuleWords.decisions }

  public mutating func pick(_ action: String) {
    self.action = action
    if runsCommands, decision == "deny" { decision = "ask" }
  }

  public func problem(_ fields: [String]) -> String? {
    if runsCommands { return trimmed(match).isEmpty ? "Enter a pattern first." : nil }
    let sent = [fields.contains("workspaceId") ? workspaceId : "", fields.contains("path") ? path : "", fields.contains("resource") ? resource : ""]
    return sent.contains { $0.contains { "*?".contains($0) } } ? "Wildcards are not supported." : nil
  }

  func wire(_ fields: [String]) -> RuleWire {
    var rule = RuleWire(scope: botId.isEmpty ? "global" : "bot", botId: botId.isEmpty ? nil : botId, action: action, decision: decision)
    if runsCommands {
      switch pattern {
      case .command: rule.command = trimmed(match)
      case .program: rule.program = trimmed(match)
      case .hostPath: rule.hostPath = trimmed(match)
      }
      return rule
    }
    func set(_ field: String, _ text: String) -> String? { fields.contains(field) && !trimmed(text).isEmpty ? trimmed(text) : nil }
    rule.workspaceId = set("workspaceId", workspaceId)
    if pathMatch == .path { rule.path = set("path", path) } else { rule.pathPrefix = set("path", path) }
    rule.resource = set("resource", resource)
    return rule
  }

  private func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
}

struct RuleWire: Encodable, Equatable, Sendable {
  let scope: String
  let botId: String?
  let action: String
  let decision: String
  var workspaceId: String?
  var path: String?
  var pathPrefix: String?
  var resource: String?
  var program: String?
  var command: String?
  var hostPath: String?

  func saved(_ rule: PolicyRule) -> Bool {
    rule.isDescribed && rule.scope == scope && rule.botId == botId && rule.action == action && rule.decision == decision && rule.resource == resource && rule.workspaceId == workspaceId
      && Self.plain(rule.path) == Self.plain(path) && Self.plain(rule.pathPrefix) == Self.plain(pathPrefix) && rule.program == program
      && Self.spaced(rule.command) == Self.spaced(command) && Self.plain(rule.hostPath) == Self.plain(hostPath) && !rule.exact && rule.hosts == nil
  }

  struct Effect: Encodable { let action: String; let workspaceId: String?; let resource: String?; let path: String? }
  var effect: Effect { Effect(action: action, workspaceId: workspaceId, resource: resource, path: path ?? pathPrefix) }

  private static func plain(_ path: String?) -> String? {
    guard let path else { return nil }
    let parts = path.split(separator: "/").filter { $0 != "." }
    return (path.hasPrefix("/") ? "/" : "") + parts.joined(separator: "/")
  }

  static func spaced(_ text: String?) -> String? { text?.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
}

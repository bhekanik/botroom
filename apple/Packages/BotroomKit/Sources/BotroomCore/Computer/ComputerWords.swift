import Foundation

enum ComputerWords {
  static func joined(_ words: [String]) -> String {
    words.count < 2 ? words.joined() : "\(words.dropLast().joined(separator: ", ")) and \(words[words.count - 1])"
  }

  static func requirement(_ capability: String) -> String {
    let parts = capability.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
    let name = parts.dropFirst().joined(separator: ":")
    guard !name.isEmpty else { return capability }
    switch parts[0] {
    case "tool": return "the \(name) tool"
    case "workspace": return "the \(name) folder"
    case "auth": return "a signed-in \(engine(name))"
    case "engine": return engine(name)
    case "file": return ["read": "reading files", "write": "writing files", "list": "listing files"][name] ?? "file \(name) access"
    case "computer": return name == "host" ? "hosting bot computers" : capability
    case "approval": return name == "native" ? "asking before agent actions" : capability
    case "exec": return name == "general" ? "full access to run any command" : capability
    default: return capability
    }
  }

  static func requirements(_ capabilities: [String]) -> String { joined(capabilities.map(requirement)) }

  static func noEligibleComputer(_ missing: [String]) -> String {
    missing.isEmpty ? "No computer can do this yet" : "No computer can do this yet: it needs \(requirements(missing))"
  }

  static func waiting(status: String, reason: String) -> String {
    if status == "waiting_dependency" { return "Waiting for an earlier task to finish" }
    if status == "waiting_resource" {
      return reason.localizedCaseInsensitiveContains("reserved") ? "Waiting for another task on this folder to finish" : "Waiting for a free computer"
    }
    let entries = reason.components(separatedBy: "; ").compactMap { part -> (name: String, why: String)? in
      guard let gap = part.range(of: ": "), gap.lowerBound > part.startIndex else { return nil }
      return (String(part[..<gap.lowerBound]), String(part[gap.upperBound...]))
    }
    let offline = entries.filter { $0.why == "offline" }.map(\.name)
    if !offline.isEmpty { return offline.count == 1 ? "\(offline[0]) is offline" : "\(joined(offline)) are offline" }
    let missing = entries.filter { $0.why.hasPrefix("missing ") }.map { $0.why.dropFirst("missing ".count).components(separatedBy: ", ") }
    if let first = missing.first {
      let shared = first.filter { capability in missing.allSatisfy { $0.contains(capability) } }
      var every: [String] = []
      for capability in missing.flatMap({ $0 }) where !every.contains(capability) { every.append(capability) }
      return "Waiting for a computer with \(requirements(shared.isEmpty ? every : shared))"
    }
    if entries.contains(where: { $0.why.hasPrefix("bot not authorized") }) { return "Waiting for a computer this bot is allowed to use" }
    if entries.contains(where: { $0.why.hasPrefix("session belongs") }) { return "Waiting for the computer that holds this session" }
    return "Waiting for a computer"
  }

  static func printed(_ value: Any?, pretty: Bool = true) -> String? {
    guard let value, let data = try? JSONSerialization.data(withJSONObject: value, options: pretty ? [.prettyPrinted, .sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes]
                                                              : [.sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes]) else { return nil }
    return String(decoding: data, as: UTF8.self)
  }

  private static func engine(_ id: String) -> String { ["claude": "Claude Code", "codex": "Codex"][id] ?? id }
}

public struct ComputerStep: Equatable, Identifiable, Sendable {
  public let id: Int
  public let at: Date
  let op: String
  let host: String?
  let url: String?
  let target: String?
  let actor: String
  let decision: String
  let outcome: String

  public var bad: Bool { decision == "denied" || outcome == "failed" }

  public var detail: String? {
    guard op == "browse.open" else { return host }
    guard let url, let parts = URLComponents(string: url), parts.scheme != nil else { return nil }
    let path = parts.percentEncodedPath.isEmpty ? "/" : parts.percentEncodedPath
    let query = parts.percentEncodedQuery.map { "?\($0)" } ?? ""
    return path == "/" && query.isEmpty ? nil : path + query
  }

  public var words: String { said + (actor.hasPrefix("person:") ? " (you)" : "") }

  public var ending: String? {
    switch decision {
    case "denied": return "Denied"
    case "waited": return "Waited for you"
    case "asked": return "Asked first"
    default: return ["failed": "Failed", "unavailable": "Didn’t run", "unknown": "Outcome unknown"][outcome]
    }
  }

  private var said: String {
    let quoted = target.map { "“\($0)”" } ?? "a control"
    switch op {
    case "browse.open": return "Opened \(host ?? "a page")"
    case "browse.read": return "Read the page"
    case "browse.back": return "Went back a page"
    case "browse.click": return "Clicked \(quoted)"
    case "browse.fill": return "Filled \(quoted)"
    case "browse.locate": return "Looked for \(quoted)"
    case "browse.secret_fill":
      let parts = (target ?? "").components(separatedBy: " · ")
      return parts[0].isEmpty ? "Filled a saved password" : "Filled \(parts[0]) into \(parts.count > 1 && !parts[1].isEmpty ? "“\(parts[1])”" : "a control")"
    case "screenshot": return "Took a screenshot"
    case "click": return target.map { "Clicked the screen at \($0.replacingOccurrences(of: ",", with: ", "))" } ?? "Clicked the screen"
    case "type": return "Typed on the keyboard"
    case "press": return "Pressed a key"
    case "scroll": return "Scrolled"
    case "shell": return "Ran a command"
    case "browser.restart": return "The browser restarted"
    case "file_read": return "Read \(target ?? "a file") from the computer"
    case "file_write": return "Put \(target ?? "a file") on the computer"
    default: return op.replacing(/[._]/, with: " ")
    }
  }

  static func decode(_ body: Data) -> [ComputerStep]? {
    guard let rows = PanelAccess.data(body)?["actions"] as? [Any] else { return nil }
    return rows.compactMap { $0 as? [String: Any] }.compactMap(Self.init)
  }
}

extension ComputerStep {
  init?(_ row: [String: Any]) {
    guard let id = JSON.count(row["id"]), let at = JSON.date(row["at"]), let op = JSON.string(row["op"]) else { return nil }
    self.init(id: id, at: at, op: op, host: JSON.string(row["host"]), url: JSON.string(row["url"]), target: JSON.string(row["target"]),
              actor: row["actor"] as? String ?? "", decision: row["decision"] as? String ?? "", outcome: row["outcome"] as? String ?? "")
  }
}

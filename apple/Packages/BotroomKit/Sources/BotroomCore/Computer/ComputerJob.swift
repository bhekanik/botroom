import Foundation

public struct ComputerJob: Equatable, Identifiable, Sendable {
  public let id: String
  public let status: String
  public let reason: String
  public let reasonCode: String?
  public let workerId: String?
  public let created: Date?
  let chatId: String?
  let engine: String?
  let command: String?
  let action: String?
  let prompt: String?
  public let workspaceId: String
  let result: Result?

  struct Result: Equatable, Sendable {
    let output: String?
    let error: String?
    let entries: String?
    let cut: Bool
    let missing: [String]?
  }

  static let terminal = ["completed", "failed", "cancelled", "needs_review"]

  public var isActive: Bool { !Self.terminal.contains(status) }
  public var failed: Bool { status == "failed" }

  public var label: String {
    if let engine { return "\(engine.prefix(1).uppercased())\(engine.dropFirst()) session" }
    if let command { return command }
    return action.map { "File \($0)" } ?? "Computer task"
  }

  public var statusWords: String {
    switch status {
    case "queued": "Queued"
    case "placed": "Starting"
    case "running": "Running"
    case "waiting_approval": "Needs your approval"
    case "waiting_worker": "Waiting for a computer"
    case "waiting_resource": "Waiting for a free slot"
    case "waiting_dependency": "Waiting on another task"
    case "completed": "Finished"
    case "failed": "Failed"
    case "cancelled": "Cancelled"
    case "needs_review": "Needs review"
    default: status.replacingOccurrences(of: "_", with: " ")
    }
  }

  public func place(_ workers: [PairedComputer]) -> String {
    let name = workers.first { $0.id == workerId }?.name
    return [statusWords, name ?? "Not placed yet", workspaceId.isEmpty ? nil : workspaceId].compactMap { $0 }.joined(separator: " · ")
  }

  public var explanation: String? {
    if status.hasPrefix("waiting_"), status != "waiting_approval" { return ComputerWords.waiting(status: status, reason: reason) }
    return reason.isEmpty ? nil : reason
  }

  public var missing: [String]? { failed ? result?.missing : nil }
  public var missingWords: String? { missing.map(ComputerWords.noEligibleComputer) }

  public var ending: DeliveryEnding? {
    guard status != "completed", reasonCode != "cancelled", let reasonCode, FailureReasons.knows(reasonCode) else { return nil }
    return .job(reasonCode)
  }

  public var output: String? { [result?.output, result?.error, result?.entries].compactMap { $0 }.first }
  public var wasCut: Bool { result?.cut == true }

  func detail(_ files: [String]) -> String {
    if !files.isEmpty { return files.joined(separator: ", ") }
    for text in [result?.output, prompt] {
      let line = text?.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty }
      if let line { return line }
    }
    return ""
  }

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]) else { return nil }
    let input = row["input"] as? [String: Any] ?? [:]
    self.id = id
    status = row["status"] as? String ?? ""
    reason = row["reason"] as? String ?? ""
    reasonCode = JSON.string(row["reasonCode"])
    workerId = JSON.string(row["workerId"])
    created = JSON.date(row["created"])
    chatId = JSON.string(row["chatId"])
    engine = JSON.string(input["engine"])
    command = JSON.string(input["command"])
    action = JSON.string(input["action"])
    prompt = JSON.string(input["prompt"])
    workspaceId = input["workspaceId"] as? String ?? ""
    result = (row["result"] as? [String: Any]).map { result in
      Result(output: JSON.string(result["output"]), error: JSON.string(result["error"]), entries: ComputerWords.printed(result["entries"]),
             cut: result["truncated"] as? Bool == true || result["eventsTruncated"] as? Bool == true,
             missing: result["code"] as? String == "no_eligible_computer" ? JSON.strings(result["missing"]) : nil)
    }
  }
}

public struct PairedComputer: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let online: Bool

  public var label: String { online ? name : "\(name) · offline" }

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), row["revoked"] as? Bool != true else { return nil }
    self.id = id
    name = row["name"] as? String ?? ""
    online = row["online"] as? Bool ?? false
  }
}

public struct JobEvent: Equatable, Identifiable, Sendable {
  public let id: Int
  let kind: String
  let said: String?
  let payload: String?

  public var line: String {
    let words = kind.replacingOccurrences(of: "_", with: " ")
    let shown = words.prefix(1).uppercased() + words.dropFirst()
    return said.map { "\(shown): \($0.prefix(160))" } ?? shown
  }

  public var log: String { "\(kind): \(payload ?? "undefined")" }

  static func decode(_ body: Data) -> [JobEvent]? {
    guard let rows = PanelAccess.data(body)?["events"] as? [Any] else { return nil }
    return rows.compactMap { $0 as? [String: Any] }.compactMap { row in
      guard let id = JSON.number(row["id"]), id.rounded() == id, abs(id) <= 9_007_199_254_740_991 else { return nil }
      let payload = row["payload"] as? [String: Any] ?? [:]
      return JobEvent(id: Int(id), kind: row["kind"] as? String ?? "", said: ["message", "text", "status", "delta"].lazy.compactMap { JSON.string(payload[$0]) }.first,
                      payload: ComputerWords.printed(row["payload"], pretty: false))
    }
  }
}

public struct JobForm: Equatable, Sendable {
  public enum Kind: String, CaseIterable, Identifiable, Sendable {
    case command, codex, claude
    public var id: String { rawValue }
    public var label: String {
      switch self {
      case .command: "Configured command"
      case .codex: "Codex session"
      case .claude: "Claude Code session"
      }
    }
  }

  public static let promptLimit = 24_000
  public static let nameLimit = 160
  static let badArguments = "Arguments must be a JSON array, for example [\"--help\"]."

  public var kind: Kind = .command
  public var workspaceId = ""
  public var workerId: String?
  public var command = ""
  public var arguments = "[\"--help\"]"
  public var prompt = ""

  public init() {}

  public var complete: Bool {
    !Self.trimmed(workspaceId).isEmpty && !Self.trimmed(kind == .command ? command : prompt).isEmpty
  }

  func body() throws(ScheduleForm.Problem) -> WireValue {
    var fields: [String: WireValue] = ["workspaceId": .text(workspaceId)]
    if let workerId { fields["workerId"] = .text(workerId) }
    guard kind == .command else {
      fields["kind"] = .text("agent"); fields["engine"] = .text(kind.rawValue); fields["prompt"] = .text(prompt)
      return .object(fields)
    }
    guard let list = try? JSONDecoder().decode(WireValue.self, from: Data(arguments.utf8)), list.list != nil else { throw .init(words: Self.badArguments) }
    fields["kind"] = .text("command"); fields["command"] = .text(command); fields["args"] = list
    return .object(fields)
  }

  func made(_ job: ComputerJob) -> Bool {
    guard job.workspaceId == workspaceId else { return false }
    return kind == .command ? job.command == command && job.engine == nil : job.engine == kind.rawValue && job.prompt == prompt
  }

  private static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
}

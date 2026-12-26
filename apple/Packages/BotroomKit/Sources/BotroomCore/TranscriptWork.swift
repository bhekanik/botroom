import Foundation

public struct TranscriptWorkFact: Codable, Hashable, Sendable, Identifiable {
  public enum Kind: String, Codable, Sendable { case input, call, result }
  public let id: String
  public internal(set) var runId: String?
  public let kind: Kind
  public let callId: String?
  public let name: String?
  public let date: Date?
  public let outcome: Outcome?
  public enum Outcome: String, Codable, Sendable { case done, waiting, failed, notRun }
}

public struct TranscriptWork: Hashable, Sendable, Identifiable {
  public let runId: String
  public let summary: String
  public var id: String { "work-" + runId }

  static func summaries(messages: [TranscriptMessage], facts: [TranscriptWorkFact]) -> [String: Self] {
    guard !facts.isEmpty else { return [:] }
    let results = facts.filter { $0.kind == .result }.reduce(into: [String: TranscriptWorkFact]()) { found, fact in
      if let id = fact.callId { found[id] = fact }
    }
    var inheritedRun: String?
    var callsByRun: [String: [TranscriptWorkFact]] = [:]
    var inputs: [String: TranscriptWorkFact] = [:]
    for fact in facts {
      if fact.kind == .input {
        inheritedRun = fact.runId
        if let run = fact.runId { inputs[run] = fact }
      }
      if fact.kind == .call, fact.name != "task_result", let run = fact.runId ?? inheritedRun { callsByRun[run, default: []].append(fact) }
    }
    var found: [String: Self] = [:]
    let replies = messages.reduce(into: [String: TranscriptMessage]()) { found, message in
      if message.speaker == .bot, message.output == nil, let run = message.runId { found[run] = message }
    }
    for (run, message) in replies {
      let calls = callsByRun[run] ?? []
      guard !calls.isEmpty else { continue }
      let start = inputs[run]
      guard let start else {
        found[run] = Self(runId: run, summary: "Work details from loaded history")
        continue
      }
      var parts = ["Worked"]
      if let date = start.date, let end = message.date, let duration = duration(end.timeIntervalSince(date)) { parts[0] += " for " + duration }
      var ordered: [(String, Int)] = []
      var waiting = 0, failed = 0, notRun = 0
      for call in calls {
        switch call.callId.flatMap({ results[$0]?.outcome }) {
        case .done:
          let kind = category(call.name ?? "")
          if let index = ordered.firstIndex(where: { $0.0 == kind }) { ordered[index].1 += 1 }
          else { ordered.append((kind, 1)) }
        case .failed: failed += 1
        case .notRun: notRun += 1
        case .waiting, nil: waiting += 1
        }
      }
      parts += ordered.map { phrase($0.0, $0.1) }
      if waiting > 0 { parts.append("\(waiting) \(waiting == 1 ? "step" : "steps") awaiting a result") }
      if failed > 0 { parts.append("\(failed) \(failed == 1 ? "step" : "steps") did not finish") }
      if notRun > 0 { parts.append("\(notRun) not run") }
      found[run] = Self(runId: run, summary: parts.joined(separator: " · "))
    }
    return found
  }

  private static func category(_ name: String) -> String {
    switch name {
    case "web_read": "read"
    case "web_search": "search"
    case "computer_run", "worker_command": "command"
    case "message_bot": "teammate"
    case "knowledge_search", "knowledge_read", "knowledge_source": "knowledge"
    default: "tool"
    }
  }

  private static func phrase(_ kind: String, _ n: Int) -> String {
    switch kind {
    case "read": "read \(n) \(n == 1 ? "page" : "pages")"
    case "command": "ran \(n) \(n == 1 ? "command" : "commands")"
    case "search": n == 1 ? "searched the web" : "searched the web \(n) times"
    case "teammate": n == 1 ? "asked a teammate" : "asked a teammate \(n) times"
    case "knowledge": n == 1 ? "checked notes" : "checked notes \(n) times"
    default: "used \(n) \(n == 1 ? "tool" : "tools")"
    }
  }

  private static func duration(_ seconds: TimeInterval) -> String? {
    guard seconds.isFinite, seconds >= 1 else { return nil }
    if seconds < 60 { return "\(Int(seconds.rounded())) s" }
    let minutes = Int((seconds / 60).rounded())
    return minutes < 60 ? "\(minutes) min" : "\(minutes / 60) h" + (minutes % 60 == 0 ? "" : " \(minutes % 60) min")
  }
}

extension TranscriptPage.Message {
  var workOutcome: TranscriptWorkFact.Outcome {
    if isError == true { return .failed }
    struct Status: Decodable { let status: String? }
    let status = textParts.compactMap { text in
      text.data(using: .utf8).flatMap { try? JSONDecoder().decode(Status.self, from: $0).status }
    }.first
    switch status {
    case "failed", "needs_review": return .failed
    case "denied", "cancelled", "expired", "invalidated", "unsupported": return .notRun
    case "pending", "queued", "running", "cancelling", "needs_input", "needs_owner_approval": return .waiting
    case let status? where status.hasPrefix("waiting_"): return .waiting
    default: return .done
    }
  }
}

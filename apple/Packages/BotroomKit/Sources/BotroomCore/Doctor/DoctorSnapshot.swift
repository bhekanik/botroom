import Foundation

public struct DoctorCase: Equatable, Identifiable, Sendable, Decodable {
  struct Judgement: Equatable, Sendable, Decodable { let decision: String; let reason: String?; let withheld: Bool }
  public struct Chat: Equatable, Sendable, Decodable { public let id: String; public let botId: String; public let title: String }
  public struct Bot: Equatable, Sendable, Decodable {
    public let id: String
    public let name: String
    private let face: WireValue?
    public var faceData: Data? { face.flatMap { try? JSONEncoder().encode($0) } }
  }

  public let id: String
  public let chat: Chat?
  public let bot: Bot?
  let status: String
  let failure: String
  let reason: String?
  let attempts: Int
  let maxAttempts: Int
  let nextAt: Double?
  let updated: Double
  let judgement: Judgement?

  public var gaveUp: Bool { status == "gave_up" }
  public var title: String { chat?.title ?? "Private chat" }
  var closedByLaterHandoff: Bool { status == "superseded" && reason == "later_handoff" }

  public var statusWords: String {
    if closedByLaterHandoff { return "Closed" }
    switch status {
    case "waiting": return "Waiting"
    case "retrying": return "Trying now"
    case "healed": return "Healed"
    case "gave_up": return "Gave up"
    case "not_retried": return "Not retried"
    case "superseded": return "Set aside"
    case "stopped": return "Stopped"
    case "skipped": return "Skipped"
    default: return "Paused"
    }
  }

  public var line: String {
    if let judged = judgementLine { return judged }
    if closedByLaterHandoff { return "Closed: a later hand-off to \(bot?.name ?? "the same bot") succeeded" }
    return bot.map { "\($0.name) · \(failure)" } ?? failure
  }

  public var sheetLine: String { "\(bot?.name ?? "A bot") · \(failure) · \(statusWords)" }

  public func detail(zone: String?, now: Date = .now) -> String {
    let age = DoctorWords.ago(updated, now: now)
    if status == "waiting", let nextAt { return "Next try \(DoctorWords.clock(nextAt, zone: zone, now: now)) · \(age)" }
    return closedByLaterHandoff || (status == "superseded" && judgement != nil) ? age : "\(attempts) of \(maxAttempts) tries · \(age)"
  }

  private var judgementLine: String? {
    guard let judgement, let word = DoctorWords.judged[judgement.decision] else { return nil }
    if judgement.withheld { return "Dream: \(word) (reason hidden, private chat)" }
    return judgement.reason.map { "Dream: \(word): \($0)" } ?? "Dream: \(word)"
  }
}

public struct DoctorEvent: Equatable, Identifiable, Sendable, Decodable {
  public let id: Int
  let at: Double
  let type: String
  let attempt: Int?
  let due: Double?
  let failure: String?
  let reason: String?
  let rule: String?
  let by: String?
  let enabled: Bool?
  let decision: String?
  let said: String?
  let saidWithheld: Bool?
  let note: String?
  let why: String?

  public func time(zone: String?) -> String { DoctorWords.time(at, zone: zone) }

  public func words(zone: String?, max: Int) -> String {
    let n = attempt ?? 0
    switch type {
    case "found": return "\(by == "nightly" ? "Found by the nightly checkup" : by == "judge" ? "Found by dream’s judgement" : "Found a failed reply"): \(failure ?? "model error")"
    case "not_eligible": return "Not retried: \(DoctorWords.why(rule))"
    case "not_retried": return "Not retried: \(DoctorWords.why(reason))"
    case "scheduled": return "Scheduled try \(n) of \(max) for \(due.map { DoctorWords.clock($0, zone: zone, now: Date(timeIntervalSince1970: at / 1000)) } ?? "")"
    case "attempt_started": return "Try \(n) started"
    case "run_started": return "Try \(n) is running"
    case "attempt_failed": return "Try \(n) failed: \(failure ?? "model error")"
    case "healed": return "The reply went through"
    case "gave_up": return reason == "exhausted" ? "Gave up after \(max) tries" : "Stopped retrying: \(reason == "limit" ? failure ?? DoctorWords.why(reason) : DoctorWords.why(reason))"
    case "superseded":
      return reason == "later_handoff" ? "Closed: a later hand-off to the same bot succeeded, so this one was not retried" : "Set aside: \(DoctorWords.why(reason))"
    case "judged":
      let told = saidWithheld == true ? " (reason hidden: another person’s private chat)" : said.flatMap { $0.isEmpty ? nil : ": \($0)" } ?? ""
      let kept = note == "not_saved" && why == "memory_full" ? " · Kept as unfinished; the note wasn’t saved because this bot’s memory is full" : ""
      return "Dream judged this \(decision.flatMap { DoctorWords.judged[$0] } ?? "for another look")\(told)\(kept)"
    case "stopped": return "Stopped by you"
    case "skipped": return "You chose not to retry"
    case "switched_off": return "Paused because the doctor was turned off"
    case "resumed": return "Looked at again because the doctor was turned on"
    case "deferred": return "Try \(n) waited: the chat was busy"
    case "restarted": return "Try \(n) went back to waiting after a restart"
    case "switch": return enabled == true ? "Doctor turned on" : "Doctor turned off"
    default: return type.replacing("_", with: " ")
    }
  }
}

public struct DoctorCaseDetail: Equatable, Sendable, Decodable {
  public let `case`: DoctorCase
  public let events: [DoctorEvent]
  public func words(_ event: DoctorEvent, zone: String?) -> String { event.words(zone: zone, max: `case`.maxAttempts) }
}

public struct DoctorGlance: Equatable, Sendable, Decodable {
  public let lastGaveUpAt: Double?
  private let waiting: Int?

  public func count(seen: Double) -> Int { (waiting ?? 0) + ((lastGaveUpAt ?? 0) > seen ? 1 : 0) }
}

public struct DoctorOverview: Equatable, Sendable, Decodable {
  struct Settings: Equatable, Sendable, Decodable { let enabled: Bool; let revision: Int }
  public struct Nightly: Equatable, Sendable, Decodable {
    struct Last: Equatable, Sendable, Decodable {
      let at: Double
      let checked: Int
      let found: Int
      let retried: Int
      let judged: Int?
      var counts: DoctorCounts { DoctorCounts(checked: checked, found: found, retried: retried) }
    }
    public let time: String
    let status: String
    let revision: Int
    let last: Last?

    public var needsTimezone: Bool { status == "needs_timezone" }
    public func note(zone: String?, now: Date = .now) -> String? {
      if needsTimezone { return nil }
      guard status == "on" else { return "Not running while the doctor is off" }
      guard let last else { return nil }
      let judged = last.judged.flatMap { $0 > 0 ? "judged \($0)" : nil }
      let result = last.retried > 0 ? "retried \(last.retried)" : last.found > 0 ? "found \(last.found), none retried" : judged == nil ? "nothing to do" : nil
      return "Last nightly checkup \(DoctorWords.clock(last.at, zone: zone, now: now)) · \([result, judged].compactMap { $0 }.joined(separator: " · "))"
    }
  }
  struct Heartbeat: Equatable, Sendable, Decodable { let lastCheckAt: Double?; let nextDueAt: Double? }
  struct Retention: Equatable, Sendable, Decodable { let closedCaseDays: Int }
  struct Summary: Equatable, Sendable, Decodable { let days: Int; let healed: Int; let waiting: Int; let gave_up: Int; let not_retried: Int }
  public struct Audit: Equatable, Identifiable, Sendable, Decodable {
    public let id: Int
    let at: Double
    let type: String
    let enabled: Bool?
    public var words: String { type == "switch" ? "You turned the doctor \(enabled == true ? "on" : "off")" : "You chose not to retry one reply" }
    public func age(now: Date = .now) -> String { DoctorWords.ago(at, now: now) }
  }

  public let nightly: Nightly?
  public let cases: [DoctorCase]
  public let audit: [Audit]
  let settings: Settings
  let retention: Retention
  let heartbeat: Heartbeat
  let summary: Summary
  let next: String?

  public var enabled: Bool { settings.enabled }
  public var summaryTitle: String { "Last \(summary.days) days" }
  public var counts: [(label: String, value: Int)] { [("Healed", summary.healed), ("Waiting", summary.waiting), ("Gave up", summary.gave_up), ("Not retried", summary.not_retried)] }
  public var keeps: String? { retention.closedCaseDays > 0 ? "Keeps \(retention.closedCaseDays) days of closed cases" : nil }

  public func heartbeatLine(zone: String?, now: Date = .now) -> String {
    let checked = heartbeat.lastCheckAt.map { "Last checked \(DoctorWords.ago($0, now: now))" } ?? "Not checked yet"
    let next = !enabled ? "Failed replies are not retried" : heartbeat.nextDueAt.map { "Next retry \(DoctorWords.clock($0, zone: zone, now: now))" } ?? "Nothing to do"
    return "\(checked) · \(next)"
  }
}

struct DoctorRan: Decodable, Sendable { let ranNow: DoctorCounts }

struct DoctorCounts: Equatable, Decodable, Sendable {
  let checked: Int
  let found: Int
  let retried: Int

  var words: String {
    checked == 0 ? "Run now: no failed replies in the last three days to look at."
      : "Run now: checked \(checked) failed \(checked == 1 ? "reply" : "replies"), found \(found), retried \(retried)."
  }
}

enum DoctorWords {
  static let judged = ["rerun": "worth running again", "done": "already done", "unfinished": "still owed"]

  static func why(_ reason: String?) -> String { reason.flatMap { reasons[$0] } ?? "it could not continue" }

  static func ago(_ at: Double, now: Date) -> String {
    let seconds = max(0, Int((now.timeIntervalSince1970 - at / 1000).rounded()))
    if seconds < 45 { return "just now" }
    if seconds < 3600 { return "\(max(1, Int((Double(seconds) / 60).rounded()))) min ago" }
    if seconds < 86_400 { return "\(Int((Double(seconds) / 3600).rounded())) h ago" }
    return "\(Int((Double(seconds) / 86_400).rounded())) d ago"
  }

  static func time(_ at: Double, zone: String?) -> String {
    var style = Date.FormatStyle(date: .omitted, time: .shortened)
    style.timeZone = self.zone(zone)
    return Date(timeIntervalSince1970: at / 1000).formatted(style)
  }

  static func clock(_ at: Double, zone: String?, now: Date) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = self.zone(zone)
    let date = Date(timeIntervalSince1970: at / 1000)
    let time = time(at, zone: zone)
    if calendar.isDate(date, inSameDayAs: now) { return time }
    if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) { return "Yesterday \(time)" }
    var style = Date.FormatStyle(date: .abbreviated, time: .omitted)
    style.timeZone = calendar.timeZone
    return "\(date.formatted(style)) \(time)"
  }

  private static func zone(_ id: String?) -> TimeZone { id.flatMap(TimeZone.init(identifier:)) ?? TimeZone(identifier: "UTC")! }

  private static let reasons = [
    "tools": "this reply had already started using tools", "exhausted": "it kept failing", "changed": "the last try failed for a different reason",
    "interrupted": "the last try was interrupted", "limit": "a used-up limit or credit won’t clear by trying again", "error": "the retry could not start",
    "newer": "a newer message or retry replaced it", "resolved": "the conversation was resolved", "cannot_send": "the person can no longer send in this chat",
    "asker": "someone else now owns the turn", "gone": "the chat is gone", "declined": "you chose not to retry",
    "later_handoff": "a later hand-off to the same bot succeeded", "not_allowed": "this hand-off is no longer allowed",
    "judged_done": "dream judged it already done", "judged_unfinished": "dream noted it as unfinished in the bot’s memory",
  ]
}

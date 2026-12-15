import Foundation

public struct WorkItem: Equatable, Identifiable, Sendable {
  public struct Watch: Equatable, Sendable {
    let host: String
    let everyMinutes: Int
    let lastChanged: Date?
    let failures: Int
  }

  public struct Goal: Equatable, Sendable {
    public let state: String
    let spentMicros: Int
    let limitMicros: Int
    let endsAt: Date?
    let sends: [String]
    let reads: [String]
  }

  public let id: String
  public let title: String
  public let doneWhen: String
  public let nextAction: String?
  public let waitingOn: String?
  public let nextActionAt: Date?
  public let ending: DeliveryEnding?
  let status: String
  let authority: String
  let updated: Date?
  let watch: Watch?
  public let goal: Goal?

  private static let statusWords = [
    "open": "Open", "working": "Working", "pausing": "Pausing", "paused": "Paused",
    "done": "Done", "closed": "Closed", "failed": "Failed", "cancelled": "Cancelled",
  ]
  private static let authorityWords = [
    "read": "Read only", "write": "Can make approved changes", "none": "No special access",
  ]

  public var state: String {
    if status == "pausing" { return "Pausing" }
    if status == "paused" { return "Paused" }
    guard let goal, goal.state != "ended" else {
      return Self.statusWords[status] ?? status.replacingOccurrences(of: "_", with: " ")
    }
    return goal.state == "limit" ? "Stopped at its limit" : "Working on its own"
  }

  public func lines(zone: TimeZone, now: Date = .now, locale: Locale = .current) -> [String] {
    var lines: [String] = []
    if let goal, goal.state != "ended" {
      lines.append("Until \(GoalPlan.day(goal.endsAt ?? now, zone: zone)) · \(GoalPlan.dollars(goal.spentMicros)) of \(GoalPlan.dollars(goal.limitMicros)) spent")
      let can = [goal.sends.isEmpty ? nil : "email \(goal.sends.joined(separator: ", "))", goal.reads.isEmpty ? nil : "read \(goal.reads.joined(separator: ", "))"].compactMap { $0 }
      if !can.isEmpty { lines.append("Can \(can.joined(separator: ", and "))") }
    }
    if let nextAction { lines.append("Next: \(nextAction)") }
    if let waitingOn { lines.append("Waiting on: \(waitingOn)") }
    if let nextActionAt { lines.append("Wake: \(nextActionAt.formatted(Date.FormatStyle(date: .numeric, time: .shortened, locale: locale, timeZone: zone)))") }
    if let watch {
      var words = "Watching: \(watch.host) · every \(watch.everyMinutes) min"
      words += watch.lastChanged.map { " · changed \(LibraryFile.age($0, now: now))" } ?? " · no change yet"
      if watch.failures > 0 { words += " · \(watch.failures) failed check\(watch.failures == 1 ? "" : "s")" }
      lines.append(words)
    }
    let authorityLabel = Self.authorityWords[authority] ?? authority.replacingOccurrences(of: "_", with: " ")
    lines.append("\(authorityLabel) · updated \(LibraryFile.age(updated, now: now))")
    return lines
  }

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]) else { return nil }
    self.id = id
    title = row["title"] as? String ?? ""
    doneWhen = row["doneWhen"] as? String ?? ""
    status = row["status"] as? String ?? ""
    authority = row["authority"] as? String ?? ""
    nextAction = JSON.string(row["nextAction"])
    waitingOn = JSON.string(row["waitingOn"])
    nextActionAt = JSON.date(row["nextActionAt"]).flatMap { $0.timeIntervalSince1970 == 0 ? nil : $0 }
    updated = JSON.date(row["updated"])
    ending = DeliveryEnding(row["ending"])
    watch = (row["watch"] as? [String: Any]).map { watch in
      let url = watch["url"] as? String ?? ""
      let parsed = URLComponents(string: url)
      let host = parsed?.host.map { host in parsed?.port.map { "\(host):\($0)" } ?? host }
      return Watch(host: host ?? url, everyMinutes: JSON.count(watch["everyMinutes"]) ?? 0, lastChanged: JSON.date(watch["lastChanged"]), failures: JSON.count(watch["failures"]) ?? 0)
    }
    goal = (row["goal"] as? [String: Any]).map { goal in
      let lines = JSON.objects(goal["lines"])
      return Goal(state: goal["state"] as? String ?? "ended", spentMicros: JSON.count(goal["spentMicros"]) ?? 0, limitMicros: JSON.count(goal["spendLimitMicros"]) ?? 0,
                  endsAt: JSON.date(goal["endsAt"]),
                  sends: lines.filter { $0["sink"] as? String == "net.send" }.flatMap { $0["recipients"] is [Any] ? JSON.strings($0["recipients"]) : JSON.strings($0["hosts"]) },
                  reads: lines.filter { $0["sink"] as? String == "net.read" }.flatMap { JSON.strings($0["hosts"]) })
    }
  }
}

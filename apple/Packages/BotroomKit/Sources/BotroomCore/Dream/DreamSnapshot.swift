import Foundation

public struct DreamJob: Equatable, Identifiable, Sendable {
  public struct Rollback: Equatable, Sendable {
    public let available: Bool
    public let noteCount: Int
    public let undoneAt: Date?
  }

  public let id: String
  public let chatId: String?
  public let status: String
  public let created: Date?
  public let report: [String: WireValue]
  public let rollback: Rollback?

  public var running: Bool { Self.runningStates.contains(status) }
  public var reason: String? { report["reason"]?.text.flatMap { $0.isEmpty ? nil : $0 } }
  public var modelUnavailable: Bool { report["failure"]?["category"]?.text == "model_unavailable" }

  public var progress: String {
    if status == "recovery_waiting" { return "Waiting to recover" }
    let total = scope.total
    return total != 0 ? "Reading \(Self.number(total)) \(total == 1 ? "chat" : "chats")" : "Reading new conversation entries"
  }

  public var statusWord: String {
    ["completed": "Finished", "failed": "Failed", "cancelled": "Stopped", "expired": "Ran out of time"][status]
      ?? status.replacingOccurrences(of: "_", with: " ")
  }

  public var notes: String { (rollback?.noteCount ?? 0) == 1 ? "note" : "\(rollback?.noteCount ?? 0) notes" }

  public var undoneWords: String { "The \(notes) from that dream \((rollback?.noteCount ?? 0) == 1 ? "is" : "are") undone." }

  public var sources: [String] {
    var seen = Set<String>()
    return (report["covered"]?.list ?? []).compactMap { $0["chatId"]?.text }.filter { seen.insert($0).inserted }
  }

  public var summary: [String] {
    let (visited, total) = (scope.visited, scope.total)
    var lines = [
      "\(visited) of \(Self.plural(total, "chat")) read · \(Self.plural(Double(count("covered")), "entry", "entries")) covered · \(count("skipped")) skipped",
      "\(Self.plural(Double(count("notes")), "note change")) · \(Self.plural(Double(count("resolved")), "chat")) resolved",
    ]
    let changed = (report["notes"]?.list ?? []).map { note in
      note["title"]?.text.flatMap { $0.isEmpty ? nil : $0 } ?? note["id"]?.text.flatMap { $0.isEmpty ? nil : $0 } ?? "Reconciled note"
    }
    if !changed.isEmpty { lines.append("Notes: \(changed.joined(separator: "; "))") }
    if let reason { lines.append(reason) }
    if let notice = report["notice"]?.text, !notice.isEmpty { lines.append(notice) }
    if let failure = report["failure"], case .object = failure {
      if modelUnavailable {
        lines.append("Dreaming’s model isn’t available. Choose another in Models.")
      } else {
        lines.append("Dreaming didn’t finish.")
      }
      if let message = failure["message"]?.text, !message.isEmpty { lines.append(message) }
    }
    return lines
  }

  public var raw: String {
    var fields = report
    fields["status"] = .text(status)
    return WireValue.object(fields).printed()
  }

  public func elapsed(now: Date) -> String? {
    guard let created else { return nil }
    let seconds = max(0, Int((now.timeIntervalSince(created)).rounded(.down)))
    return seconds < 60 ? "\(seconds)s" : "\(seconds / 60)m \(seconds % 60)s"
  }

  public func when(zone: String, locale: Locale = .current) -> String? {
    guard let created else { return nil }
    return DreamClock.moment(created, zone: zone, locale: locale)
  }

  public func undone(zone: String, locale: Locale = .current) -> String? {
    guard let at = rollback?.undoneAt else { return nil }
    let style = Date.FormatStyle(locale: locale, timeZone: DreamClock.timeZone(zone)).day().month(.abbreviated)
    return "Undone · \(at.formatted(style))"
  }

  public func help(zone: String, locale: Locale = .current) -> String {
    if let undone = undone(zone: zone, locale: locale) { return undone }
    return statusWord + (when(zone: zone, locale: locale).map { " · \($0) (\(DreamClock.valid(zone)))" } ?? "")
  }

  static let runningStates: Set<String> = ["running", "recovery_waiting"]

  private var scope: (visited: Int, total: Double) {
    let scope = report["scope"]
    return (scope?["visitedChats"]?.list?.count ?? 0, Self.double(scope?["totalChats"]) ?? 0)
  }

  private func count(_ field: String) -> Int { report[field]?.list?.count ?? 0 }

  private static func double(_ value: WireValue?) -> Double? {
    switch value {
    case .integer(let whole): Double(whole)
    case .number(let number): number
    default: nil
    }
  }

  static func number(_ value: Double) -> String {
    value.rounded() == value && abs(value) < 9e15 ? String(Int(value)) : String(value)
  }

  private static func plural(_ n: Double, _ one: String, _ many: String? = nil) -> String {
    "\(number(n)) \(n == 1 ? one : many ?? "\(one)s")"
  }

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), let status = row["status"] as? String,
          let report = (try? JSONSerialization.data(withJSONObject: row["report"] as? [String: Any] ?? [:])).flatMap({ try? JSONDecoder().decode([String: WireValue].self, from: $0) })
    else { return nil }
    self.id = id
    self.status = status
    self.chatId = JSON.string(row["chatId"])
    self.created = JSON.date(row["created"])
    self.report = report
    if let rollback = row["rollback"] as? [String: Any] {
      self.rollback = Rollback(available: rollback["available"] as? Bool == true, noteCount: JSON.count(rollback["noteCount"]) ?? 0, undoneAt: JSON.date(rollback["undoneAt"]))
    } else {
      self.rollback = nil
    }
  }
}

public struct DreamNightly: Equatable, Sendable {
  public let enabled: Bool
  public let time: String?
  public let timezone: String?

  public var line: String {
    guard enabled, let time, let timezone else { return "Off" }
    return "Nightly at \(time) · \(timezone)"
  }

  public var now: String {
    guard enabled, let time, let timezone else { return "Now: off" }
    return "Now: on at \(time) · \(timezone)"
  }

  init?(_ row: [String: Any]?) {
    guard let row else { return nil }
    enabled = row["enabled"] as? Bool == true
    let spec = row["spec"] as? [String: Any]
    time = JSON.string(spec?["time"])
    timezone = JSON.string(spec?["timezone"])
  }
}

public struct DreamConversation: Equatable, Sendable {
  public let chatId: String
  public let excluded: Bool
  public let revision: Int

  public var help: String { excluded ? "Excluded from Dreaming" : "Included in Dreaming" }
  public var action: String { excluded ? "Include" : "Exclude from Dreaming" }
}

public struct DreamSnapshot: Equatable, Sendable {
  public let chatId: String?
  public let mine: Bool
  public let owner: String?
  public let canStartChats: Bool
  public let available: Bool
  public let jobs: [DreamJob]
  public let nightly: DreamNightly?
  public let conversation: DreamConversation?
  public let workspaceZone: String

  public var latest: DreamJob? { jobs.first }
  public var running: DreamJob? { latest.flatMap { $0.running ? $0 : nil } }
  public var lastReport: DreamJob? { latest.flatMap { $0.running ? nil : $0 } }
  public var showsDreamNow: Bool { chatId != nil && running == nil && conversation?.excluded != true }
  public var ownerOnly: String { "Only \(owner ?? "the bot’s owner") can change this." }

  static func decode(_ body: Data, botId: String, chatId: String?) -> DreamSnapshot? {
    guard let data = PanelAccess.data(body), data["bots"] is [Any] else { return nil }
    let bot = JSON.objects(data["bots"]).first { JSON.string($0["id"]) == botId }
    let access = bot?["access"] as? [String: Any]
    let dream = data["dream"] as? [String: Any]
    let chat = JSON.objects(data["chats"]).first { JSON.string($0["id"]) == chatId && JSON.string($0["kind"]) == "desk" }
    var conversation: DreamConversation?
    if dream != nil, let chat, let id = JSON.string(chat["id"]), (chat["access"] as? [String: Any])?["mine"] as? Bool == true,
       let lifecycle = chat["lifecycle"] as? [String: Any], let revision = JSON.count(lifecycle["revision"]) {
      conversation = DreamConversation(chatId: id, excluded: lifecycle["excluded"] as? Bool == true, revision: revision)
    }
    return DreamSnapshot(
      chatId: chatId, mine: PanelOwner.mine(data, botId: botId), owner: JSON.string(access?["owner"]),
      canStartChats: access?["limited"] as? Bool != true && access?["groupOnly"] as? Bool != true,
      available: dream != nil, jobs: JSON.objects(dream?["jobs"]).compactMap(DreamJob.init),
      nightly: DreamNightly(dream?["settings"] as? [String: Any]), conversation: conversation,
      workspaceZone: JSON.string((data["settings"] as? [String: Any])?["timezone"]) ?? "UTC")
  }
}

public struct DreamPreview: Equatable, Sendable, Identifiable {
  public let id: String
  public let botId: String
  public let time: String
  public let timezone: String
  public let occurrences: [Date]
  public let limits: String

  public func lines(locale: Locale = .current) -> [String] {
    ["\(time) · \(timezone)"] + occurrences.map { DreamClock.moment($0, zone: timezone, locale: locale) }
  }

  static func decode(_ body: Data) -> DreamPreview? {
    guard let data = PanelAccess.data(body), let id = JSON.string(data["id"]), let botId = JSON.string(data["botId"]),
          let spec = data["spec"] as? [String: Any], let time = JSON.string(spec["time"]), let timezone = JSON.string(spec["timezone"]),
          let listed = data["occurrences"] as? [Any] else { return nil }
    return DreamPreview(id: id, botId: botId, time: time, timezone: timezone, occurrences: listed.compactMap(JSON.date), limits: data["limits"] as? String ?? "")
  }
}

public enum DreamClock {
  public static func valid(_ zone: String) -> String { TimeZone(identifier: zone) == nil ? "UTC" : zone }

  static func timeZone(_ zone: String) -> TimeZone { TimeZone(identifier: zone) ?? TimeZone(identifier: "UTC")! }

  public static func moment(_ date: Date, zone: String, locale: Locale = .current) -> String {
    let formatter = DateFormatter()
    formatter.locale = locale
    formatter.timeZone = timeZone(zone)
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    return formatter.string(from: date)
  }
}

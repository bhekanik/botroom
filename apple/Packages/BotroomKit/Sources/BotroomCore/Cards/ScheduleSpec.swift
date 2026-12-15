import Foundation

public enum ScheduleSpec: Equatable, Sendable {
  public struct Window: Equatable, Sendable {
    public let days: [Int]
    public let start: String
    public let end: String
    public let timezone: String?
  }

  public enum MonthDay: Equatable, Sendable { case day(Int), last }

  public struct Watch: Equatable, Sendable {
    public enum Source: String, Sendable { case mail = "mail_search", calendar = "calendar_read", todo = "ms_todo" }
    public let source: Source
    public let query: [String: String]
    public let label: String
    public let everyMinutes: Int
    public let standing: [String]
  }

  case once(Date)
  case interval(minutes: Int, window: Window?)
  case daily(time: String, timezone: String?)
  case weekly(days: [Int], time: String, timezone: String?)
  case monthly(day: MonthDay, time: String, timezone: String?)
  case watch(Watch)

  public var isWatch: Bool { if case .watch = self { true } else { false } }

  public var timezone: String? {
    switch self {
    case .daily(_, let zone), .weekly(_, _, let zone), .monthly(_, _, let zone): zone
    case .interval(_, let window): window?.timezone
    case .once, .watch: nil
    }
  }

  init?(_ value: Any?) {
    guard let row = value as? [String: Any], let type = JSON.string(row["type"]) else { return nil }
    let time = JSON.string(row["time"])
    let timezone = JSON.string(row["timezone"])
    let days = Self.days(row["days"])
    switch type {
    case "once":
      guard let at = JSON.date(row["at"]) ?? JSON.string(row["at"]).flatMap(Self.date) else { return nil }
      self = .once(at)
    case "interval":
      guard let minutes = Self.minutes(row["minutes"]) else { return nil }
      var window: Window?
      if row["days"] != nil || row["start"] != nil || row["end"] != nil {
        guard let days, let start = JSON.string(row["start"]), let end = JSON.string(row["end"]) else { return nil }
        window = Window(days: days, start: start, end: end, timezone: timezone)
      }
      self = .interval(minutes: minutes, window: window)
    case "daily":
      guard let time else { return nil }
      self = .daily(time: time, timezone: timezone)
    case "weekly":
      guard let time, let days else { return nil }
      self = .weekly(days: days, time: time, timezone: timezone)
    case "monthly":
      guard let time else { return nil }
      if row["day"] as? String == "last" {
        self = .monthly(day: .last, time: time, timezone: timezone)
      } else if let day = JSON.number(row["day"]), day.rounded() == day, (1...31).contains(Int(day)) {
        self = .monthly(day: .day(Int(day)), time: time, timezone: timezone)
      } else {
        return nil
      }
    case "arrival_watch":
      guard let source = row["source"] as? [String: Any], let tool = JSON.string(source["tool"]).flatMap(Watch.Source.init(rawValue:)),
            let every = Self.minutes(row["everyMinutes"]) else { return nil }
      let args = source["args"] as? [String: Any] ?? [:]
      let words = args["query"] as? [String: Any] ?? [:]
      var query: [String: String] = [:]
      for key in ["from", "subject", "text"] { query[key] = JSON.string(words[key]) }
      query["query"] = JSON.string(args["query"])
      query["list"] = JSON.string(args["list"])
      query["status"] = JSON.string(args["status"])
      self = .watch(Watch(source: tool, query: query, label: JSON.string(row["label"]) ?? "your account",
                          everyMinutes: every, standing: JSON.strings(row["standing"])))
    default:
      return nil
    }
  }

  private static func days(_ value: Any?) -> [Int]? {
    guard let list = value as? [Any], !list.isEmpty else { return nil }
    let days = list.compactMap { JSON.number($0) }.filter { $0.rounded() == $0 && (0...6).contains($0) }.map(Int.init)
    return days.count == list.count ? days : nil
  }

  private static func minutes(_ value: Any?) -> Int? {
    guard let number = JSON.number(value), number >= 1, number <= 10_000_000, number.rounded() == number else { return nil }
    return Int(number)
  }

  private static func date(_ text: String) -> Date? {
    (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ?? (try? Date(text, strategy: .iso8601))
  }
}

extension ScheduleSpec {
  public static func every(_ minutes: Int) -> String {
    if minutes % 1440 == 0 { return minutes == 1440 ? "Every day" : "Every \(minutes / 1440) days" }
    if minutes % 60 == 0 { return minutes == 60 ? "Every hour" : "Every \(minutes / 60) hours" }
    return minutes == 1 ? "Every minute" : "Every \(minutes) minutes"
  }

  static func describe(days: [Int]) -> String {
    let names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    let list = Array(Set(days)).sorted()
    if list.count == 7 { return "Every day" }
    if list == [1, 2, 3, 4, 5] { return "Weekdays" }
    if list == [0, 6] { return "Weekends" }
    if list.count > 2, let first = list.first, let last = list.last, last - first == list.count - 1 { return "\(names[first])–\(names[last])" }
    return list.map { names[$0] }.joined(separator: ", ")
  }

  static func ordinal(_ number: Int) -> String {
    if (11...13).contains(number % 100) { return "\(number)th" }
    switch number % 10 {
    case 1: return "\(number)st"
    case 2: return "\(number)nd"
    case 3: return "\(number)rd"
    default: return "\(number)th"
    }
  }

  public func words(workspaceZone: String? = nil, device: TimeZone = .current, locale: Locale = .current) -> String {
    let zone = timezone.flatMap { $0 == workspaceZone ? nil : " · \($0)" } ?? ""
    switch self {
    case .once(let at):
      return "Once · \(Self.moment(at, zone: device, locale: locale))"
    case .interval(let minutes, let window):
      guard let window else { return Self.every(minutes) }
      return "\(Self.every(minutes)) · \(Self.describe(days: window.days)) \(window.start)–\(window.end)\(zone)"
    case .daily(let time, _): return "Daily at \(time)\(zone)"
    case .weekly(let days, let time, _): return "\(Self.describe(days: days)) at \(time)\(zone)"
    case .monthly(let day, let time, _):
      switch day {
      case .last: return "Monthly on the last day at \(time)\(zone)"
      case .day(let number): return "Monthly on the \(Self.ordinal(number)) at \(time)\(zone)"
      }
    case .watch(let watch): return "Watch · \(watch.arrival) · \(Self.every(watch.everyMinutes).lowercased())"
    }
  }

  static func moment(_ date: Date, zone: TimeZone, locale: Locale) -> String {
    date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: locale, timeZone: zone))
  }
}

extension ScheduleSpec.Watch {
  public var kind: String {
    switch source {
    case .mail: "mail watch"
    case .calendar: "calendar watch"
    case .todo: "to do watch"
    }
  }

  public var watched: String {
    switch source {
    case .mail: "your mail"
    case .calendar: "your calendar"
    case .todo: "your Microsoft To Do"
    }
  }

  public var arrival: String {
    switch source {
    case .calendar:
      return "calendar changes in \(label)" + (query["query"].map { " matching “\($0)”" } ?? "")
    case .todo:
      let kind = query["status"] == "completed" ? "completed tasks" : "tasks"
      return "new \(kind) in \(query["list"].map { "the \($0) list in Microsoft To Do" } ?? label)"
    case .mail:
      let parts = [query["from"].map { "from \($0)" }, query["subject"].map { "about “\($0)”" }, query["text"].map { "matching “\($0)”" }].compactMap { $0 }
      return (["new mail in \(label)"] + parts).joined(separator: " ")
    }
  }

  public var rhythm: String { ScheduleSpec.every(everyMinutes).lowercased() }

  public var standingSentence: String? {
    guard let words = standingList else { return nil }
    return "It will also do these on its own: \(words). Each is recorded and you can undo it. It will ask before anything else."
  }
}

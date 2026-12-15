import Foundation

public enum UsageWords {
  public static func money(_ micros: Double?) -> String {
    let amount = max(0, micros ?? 0), value = amount / 1_000_000
    if value == 0 { return "$0.00" }
    if value < 0.01 { return String(format: "$%.4f", locale: posix, (amount / 100).rounded() / 10_000) }
    return "$" + grouped(value, least: 2, most: 2)
  }

  public static func tokens(_ tokens: Double) -> String {
    let count = max(0, tokens.rounded())
    if count < 1000 { return grouped(count, least: 0, most: 0) }
    let (value, unit) = count >= 1e9 ? (count / 1e9, "B") : count >= 1e6 ? (count / 1e6, "M") : (count / 1e3, "k")
    if value >= 100 { return "\(Int(value.rounded()))\(unit)" }
    let text = String(format: "%.1f", locale: posix, value)
    return (text.hasSuffix(".0") ? String(text.dropLast(2)) : text) + unit
  }

  public static func duration(_ seconds: Double) -> String {
    let whole = Int(max(0, seconds.rounded()))
    if whole < 60 { return "\(whole)s" }
    let minutes = Int((Double(whole) / 60).rounded())
    if minutes < 60 { return "\(minutes)m" }
    let rest = minutes % 60
    return rest == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(rest)m"
  }

  public static func value(_ value: Double, _ view: UsageView) -> String {
    switch view {
    case .money: money(value)
    case .tokens: tokens(value)
    case .time: duration(value)
    }
  }

  public static func tick(_ value: Double, _ view: UsageView) -> String {
    guard view == .money else { return self.value(value, view) }
    let usd = value / 1_000_000
    if usd == 0 { return "$0" }
    return usd < 1 ? String(format: "$%.2f", locale: posix, usd) : "$" + grouped(usd, least: 0, most: 1)
  }

  public static func niceMax(_ max: Double) -> Double {
    guard max > 0 else { return 1 }
    let step = max / 2, magnitude = pow(10, floor(log10(step)))
    return ([1, 2, 2.5, 5, 10].map { $0 * magnitude }.first { $0 >= step } ?? 10 * magnitude) * 2
  }

  public struct Delta: Equatable, Sendable {
    public enum Direction: Sendable { case up, down, same, new }
    public let direction: Direction
    public let label: String
  }

  public static func delta(_ current: Double, _ previous: Double) -> Delta? {
    if current <= 0, previous <= 0 { return nil }
    if previous <= 0 { return Delta(direction: .new, label: "New") }
    let change = Int((((current - previous) / previous) * 100).rounded())
    if change == 0 { return Delta(direction: .same, label: "Same") }
    return Delta(direction: change > 0 ? .up : .down, label: "\(abs(change))%")
  }

  public static func month(_ month: String, year: Bool = true, locale: Locale = .current) -> String { format(date(month), year ? "MMMM y" : "MMMM", locale: locale) ?? month }

  public static func shift(_ month: String, by offset: Int) -> String {
    guard let date = date(month), let moved = calendar.date(byAdding: .month, value: offset, to: date) else { return month }
    return format(moved, "y-MM", locale: posix) ?? month
  }

  public static func day(_ day: String, locale: Locale = .current) -> String { format(date(day), "EEE d MMM", locale: locale) ?? day }

  public static func compared(_ report: UsageReport, locale: Locale = .current) -> String {
    let previous = month(report.previousMonth, year: false, locale: locale)
    guard report.comparedTo == "same_time_last_month", let today = report.today, let day = Int(today.suffix(2)) else { return "vs \(previous)" }
    let short = previous.prefix(3)
    return day <= 1 ? "vs 1 \(short)" : "vs 1–\(day) \(short)"
  }

  public static func runTime(_ at: Double, timezone: String, locale: Locale = .current) -> String {
    format(Date(timeIntervalSince1970: at / 1000), "d MMM, HH:mm", zone: TimeZone(identifier: timezone) ?? .current, locale: locale) ?? ""
  }

  public static func headline(amountMicros: Double, tokens: Double, seconds: Double = 0) -> String {
    if amountMicros > 0 { return money(amountMicros) }
    if tokens > 0 { return "\(self.tokens(tokens)) tokens" }
    return duration(seconds)
  }

  public static func unreported(_ plans: [UsageReport.Plan]) -> String? {
    let notes = plans.filter { $0.id != "chatgpt" && $0.unreported > 0 }.map { plan in
      "\(Int(plan.unreported)) \(plan.label) \(plan.unreported == 1 ? "session" : "sessions") not reported by \(plan.label)"
    }
    return notes.isEmpty ? nil : "\(notes.joined(separator: "; ")), so those sessions count without tokens."
  }

  public static func job(_ job: String?) -> String {
    switch job {
    case "conversation": "Conversations"
    case "compaction": "Compaction"
    case "naming": "Naming chats"
    case "dreaming": "Dreaming"
    case "attachment_reading": "Reading attachments"
    case "coding_agents": "Coding agents"
    case "computer_time": "Computer time"
    case "voice": "Voice (dictation and read-aloud)"
    case "web_search": "Web search"
    case "fixed": "Fixed costs"
    default: "Other"
    }
  }

  public static func route(_ provider: String) -> String {
    ["openai": "ChatGPT", "openai-codex": "ChatGPT (Codex)", "openrouter": "OpenRouter"][provider] ?? provider
  }

  public static func jobDetail(_ job: UsageReport.Job, plans: [UsageReport.Plan]) -> String {
    let unreported = Int(plans.filter { $0.id != "chatgpt" }.reduce(0) { $0 + $1.unreported })
    let routes = job.routes ?? []
    return [
      job.amountMicros > 0 && job.tokens > 0 ? "\(tokens(job.tokens)) tokens" : nil,
      job.job == "computer_time" && job.amountMicros > 0 ? duration(job.seconds) : nil,
      job.job == "coding_agents" && unreported > 0 ? "\(unreported) \(unreported == 1 ? "session" : "sessions") not reported by the agent" : nil,
      job.job == "fixed" ? "Pro-rated per day" : nil,
      routes.isEmpty ? nil : "via \(routes.map(route).joined(separator: ", "))",
    ].compactMap { $0 }.joined(separator: " · ")
  }

  public static func describe(_ day: UsageReport.Day, _ view: UsageView) -> String {
    let parts = day.parts(view).map { "\($0.source.label) \(value($0.value, view))" }
    return ([value(day.total(view), view)] + parts).joined(separator: ", ")
  }

  public static func summary(_ report: UsageReport, _ view: UsageView, locale: Locale = .current) -> String {
    let totals = report.daily.map { $0.total(view) }
    let opening = "\(view.title) per day, \(month(report.month, locale: locale))."
    guard let peak = totals.indices.max(by: { totals[$0] < totals[$1] }), totals[peak] > 0 else { return "\(opening) Nothing recorded." }
    let first = totals.firstIndex(of: totals[peak]) ?? peak
    return "\(opening) Total \(value(totals.reduce(0, +), view)); highest \(day(report.daily[first].day, locale: locale)) at \(value(totals[first], view))."
  }

  public static func nothing(_ report: UsageReport, _ view: UsageView, locale: Locale = .current) -> String {
    let what = switch view {
    case .money: "spend"
    case .tokens: "tokens"
    case .time: "computer time"
    }
    return "No \(what) in \(month(report.month, locale: locale))"
  }

  private static let posix = Locale(identifier: "en_US_POSIX")
  private static let calendar: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
    return calendar
  }()

  private static func grouped(_ value: Double, least: Int, most: Int) -> String {
    value.formatted(.number.precision(.fractionLength(least...most)).grouping(.automatic).rounded(rule: .toNearestOrAwayFromZero).locale(Locale(identifier: "en_US")))
  }

  private static func date(_ text: String) -> Date? {
    let parts = text.split(separator: "-").compactMap { Int($0) }
    guard parts.count >= 2 else { return nil }
    return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts.count > 2 ? parts[2] : 1))
  }

  private static func format(_ date: Date?, _ pattern: String, zone: TimeZone = .gmt, locale: Locale = .current) -> String? {
    guard let date else { return nil }
    let formatter = DateFormatter()
    formatter.calendar = calendar
    formatter.locale = locale
    formatter.timeZone = zone
    formatter.dateFormat = pattern
    return formatter.string(from: date)
  }
}

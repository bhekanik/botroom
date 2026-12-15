import Foundation

public struct BotSchedule: Equatable, Identifiable, Sendable {
  public enum Suppressed: Equatable, Sendable { case rule(String), other }

  public let id: String
  public let chatId: String
  public let prompt: String
  public let spec: ScheduleSpec?
  public let callMe: Bool
  public let enabled: Bool
  public let revision: Int
  public let runsAsYou: Bool
  public let nextDue: Date?
  public let watchProblem: Bool
  public let watchLastArrival: Date?
  public let suppressed: Suppressed?
  public let ending: DeliveryEnding?
  let botId: String
  let type: String

  public var isWatch: Bool { type == "arrival_watch" }
  public var watch: ScheduleSpec.Watch? { if case .watch(let watch) = spec { watch } else { nil } }
  public var canRunNow: Bool { runsAsYou && !isWatch }
  public func canDelete(mine: Bool) -> Bool { runsAsYou || mine }

  public var title: String {
    let held = prompt.firstMatch(of: #/^Run the "(.+?)" routine you had in /#).map { String($0.1) } ?? prompt
    return held.isEmpty ? "Scheduled task" : held
  }

  public func line(workspaceZone: String?, locale: Locale = .current) -> String {
    let base = spec?.words(workspaceZone: workspaceZone, locale: locale) ?? ""
    let what = callMe ? "\(base) · Call me" : base
    if !enabled { return "\(what) · Paused" }
    if suppressed != nil { return "\(what) · Stopped" }
    return nextDue.map { "\(what) · Next \(Self.moment($0, zone: spec?.timezone, locale: locale))" } ?? what
  }

  public func suppressedWords(botName: String) -> String? {
    switch suppressed {
    case nil: nil
    case .rule(let text): "Your rule “\(text)” stops this schedule. Ask \(botName) to forget it to run this again."
    case .other: "A rule stops this schedule. Ask \(botName) to forget it to run this again."
    }
  }

  public static func moment(_ date: Date, zone: String?, locale: Locale = .current) -> String {
    date.formatted(Date.FormatStyle(locale: locale, timeZone: zone.flatMap(TimeZone.init(identifier:)) ?? .current)
      .weekday(.abbreviated).day().month(.abbreviated).hour(.twoDigits(amPM: .abbreviated)).minute(.twoDigits))
  }

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), let botId = JSON.string(row["botId"]), let spec = row["spec"] as? [String: Any] else { return nil }
    self.id = id
    self.botId = botId
    chatId = row["chatId"] as? String ?? ""
    prompt = row["prompt"] as? String ?? ""
    type = spec["type"] as? String ?? ""
    self.spec = ScheduleSpec(spec)
    callMe = spec["delivery"] as? String == "call"
    enabled = row["enabled"] as? Bool ?? false
    revision = JSON.count(row["revision"]) ?? 0
    runsAsYou = row["runsAsYou"] as? Bool != false
    nextDue = JSON.date(row["nextDue"])
    watchProblem = row["watchProblem"] as? String == "read_failed"
    watchLastArrival = JSON.date(row["watchLastArrival"])
    suppressed = (row["suppressedBy"] as? [String: Any]).map { JSON.string($0["text"]).map(Suppressed.rule) ?? .other }
    ending = DeliveryEnding(row["ending"])
  }
}

public struct ScheduleProposalRow: Equatable, Identifiable, Sendable {
  public let id: String
  public let prompt: String
  public let spec: ScheduleSpec?
  let chatId: String

  public func line(workspaceZone: String?) -> String { "Needs your approval · \(spec?.words(workspaceZone: workspaceZone) ?? "")" }

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), row["status"] as? String == "pending" else { return nil }
    self.id = id
    prompt = row["prompt"] as? String ?? ""
    chatId = row["chatId"] as? String ?? ""
    spec = ScheduleSpec(row["spec"])
  }
}

extension ScheduleSpec.Watch {
  public static let standingWords: [(tool: String, words: String)] = [
    ("mail_archive", "Archive the mail"), ("mail_mark_read", "Mark the mail read"), ("mail_label", "Put one of your labels on the mail"),
    ("calendar_hold", "Add a hold to your calendar, with no guests"),
  ]

  public var title: String {
    switch source {
    case .mail: "Mail watch"
    case .calendar: "Calendar watch"
    case .todo: "To Do watch"
    }
  }

  public var choices: [(tool: String, words: String)] {
    switch source {
    case .todo: []
    case .calendar: Self.standingWords.filter { $0.tool == "calendar_hold" }
    case .mail: Self.standingWords
    }
  }

  public var granted: [String] { standing.filter { tool in Self.standingWords.contains { $0.tool == tool } } }

  var standingList: String? {
    let words = granted.compactMap { tool in Self.standingWords.first { $0.tool == tool }?.words }.map { $0.prefix(1).lowercased() + $0.dropFirst() }
    return words.isEmpty ? nil : words.joined(separator: ", ")
  }

  public var standingLine: String { standingList.map { "Does on its own: \($0)" } ?? "Only reads" }
}

import Foundation

public struct BotHeartbeat: Equatable, Sendable, Decodable {
  public let botId: String
  public let state: String
  public let intervalMinutes: Int
  public let morningTime: String?
  public let quietWindows: [QuietWindow]
  public let botQuietWindows: [QuietWindow]?
  public let reason: String?
  public let agenda: String?
  public let pausedByOwner: Bool?
  public let lastOutcome: String?
  public let lastSummary: String?
  public let siblingChangeId: Int?
  private let nextBeatMs: Double?
  private let lastBeatMs: Double?

  enum CodingKeys: String, CodingKey {
    case botId, state, intervalMinutes, morningTime, quietWindows, botQuietWindows, reason, agenda, pausedByOwner, lastOutcome, lastSummary, siblingChangeId
    case nextBeatMs = "nextBeatAt", lastBeatMs = "lastBeatAt"
  }

  public var nextBeatAt: Date? { nextBeatMs.map { Date(timeIntervalSince1970: $0 / 1000) } }
  public var lastBeatAt: Date? { lastBeatMs.map { Date(timeIntervalSince1970: $0 / 1000) } }
  public var isPaused: Bool { pausedByOwner == true || state == "paused" || state == "auto_paused" }

  public var stateLabel: String {
    switch state {
    case "active": "Daily plan"
    case "paused": "Paused"
    case "auto_paused": "Auto-paused"
    default: "Event-only"
    }
  }

  public var rhythm: String {
    switch state {
    case "dormant": return reason ?? "Event-only: wakes for your messages, timers, and watches"
    case "paused", "auto_paused": return reason ?? "Daily planning is paused"
    default:
      return ["Daily at \(morningTime ?? "08:00")", reason].compactMap { $0 }.joined(separator: " · ")
    }
  }

  public var lastOutcomeWords: String? { lastOutcome.map(Self.outcome) }

  public static func interval(_ minutes: Int) -> String {
    if minutes < 60 { return "every \(minutes) min" }
    if minutes % 1440 == 0 { return minutes == 1440 ? "daily" : "every \(minutes / 1440) days" }
    if minutes % 60 == 0 { return minutes == 60 ? "hourly" : "every \(minutes / 60) hours" }
    return "every \(minutes) min"
  }

  static func outcome(_ value: String) -> String { value.replacingOccurrences(of: "_", with: " ") }

  public static func when(_ date: Date, zone: TimeZone, now: Date = .now, locale: Locale = .current) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let time = date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, timeZone: zone))
    if calendar.isDate(date, inSameDayAs: now) { return "today at \(time)" }
    let day = date.formatted(Date.FormatStyle(locale: locale, timeZone: zone).month(.abbreviated).day())
    return "\(day) at \(time)"
  }
}

public struct HeartbeatRun: Equatable, Identifiable, Sendable, Decodable {
  public let id: String
  public let trigger: String
  public let status: String
  public let verdict: String?
  public let summary: String?
  public let error: String?
  private let createdMs: Double

  enum CodingKeys: String, CodingKey {
    case id, trigger, status, verdict, summary, error
    case createdMs = "created"
  }

  public var created: Date { Date(timeIntervalSince1970: createdMs / 1000) }
  public var failed: Bool { status == "failed" || status == "interrupted" }
  public var badge: String { failed ? status : verdict.map(BotHeartbeat.outcome) ?? status }
  public var title: String { "\(trigger.prefix(1).uppercased() + trigger.dropFirst()) · \(badge.prefix(1).uppercased() + badge.dropFirst())" }
  public var detail: String { error.map { "Failed: \($0)" } ?? summary ?? "Completed (\(badge))" }
}

public struct UpcomingWake: Equatable, Identifiable, Sendable, Decodable {
  public let id: String
  public let title: String
  public let status: String
  private let nextActionMs: Double

  enum CodingKeys: String, CodingKey {
    case id, title, status
    case nextActionMs = "nextActionAt"
  }

  public var nextActionAt: Date { Date(timeIntervalSince1970: nextActionMs / 1000) }
}

public struct ActiveWatch: Equatable, Identifiable, Sendable, Decodable {
  public let id: String
  public let kind: String
  public let label: String
  public let workItemId: String?
  private let nextCheckMs: Double?

  enum CodingKeys: String, CodingKey {
    case id, kind, label, workItemId
    case nextCheckMs = "nextCheckAt"
  }

  public var nextCheckAt: Date? { nextCheckMs.map { Date(timeIntervalSince1970: $0 / 1000) } }
  public var helpText: String {
    kind == "url" ? "Page watch · wakes only when this page changes" : "Event watch · wakes only when a matching item arrives"
  }
}

struct HeartbeatDetails: Decodable, Sendable {
  let heartbeat: BotHeartbeat
  let recentRuns: [HeartbeatRun]
  let upcomingWakes: [UpcomingWake]?
  let activeWatches: [ActiveWatch]?
}

struct HeartbeatRunReceipt: Decodable, Sendable {
  let ran: Bool
  let reason: String?

  var refusal: String? {
    guard !ran else { return nil }
    switch reason {
    case "already_running", "already_claimed": return "A heartbeat check is already running for this bot."
    case "bot_missing": return "Bot not found."
    case nil: return "The check did not start."
    case let other?: return other
    }
  }
}

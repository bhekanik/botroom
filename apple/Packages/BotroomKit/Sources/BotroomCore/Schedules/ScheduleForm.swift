import Foundation

public struct ScheduleForm: Equatable, Sendable {
  public enum Repeat: String, CaseIterable, Identifiable, Sendable {
    case daily, weekly, monthly, interval, once
    public var id: String { rawValue }
    public var label: String {
      switch self {
      case .daily: "Every day"
      case .weekly: "On chosen days"
      case .monthly: "Monthly"
      case .interval: "Every few minutes or hours"
      case .once: "Once"
      }
    }
  }

  public struct Problem: Error, Equatable, Sendable { public let words: String }

  public static let week: [(day: Int, short: String)] = [(1, "Mon"), (2, "Tue"), (3, "Wed"), (4, "Thu"), (5, "Fri"), (6, "Sat"), (0, "Sun")]
  public static let weekdays = [1, 2, 3, 4, 5]
  public static let everyDay = [0, 1, 2, 3, 4, 5, 6]
  public static let monthDays = (1...31).map(String.init) + ["last"]

  public var kind: Repeat = .daily
  public var time = "09:00"
  public var days = weekdays
  public var day = "1"
  public var minutes = "60"
  public var windowed = false
  public var start = "08:00"
  public var end = "18:00"
  public var at: Date
  public var zone: String
  public var callMe = false

  public init(zone: String, now: Date = .now) {
    self.zone = zone
    at = Date(timeIntervalSince1970: (now.timeIntervalSince1970 / 3600).rounded(.down) * 3600 + 3600)
  }

  public init(_ spec: ScheduleSpec, zone: String, callMe: Bool = false, now: Date = .now) {
    self.init(zone: spec.timezone ?? zone, now: now)
    self.callMe = callMe
    switch spec {
    case .daily(let time, _): kind = .daily; self.time = time
    case .weekly(let days, let time, _): kind = .weekly; self.time = time; self.days = days
    case .monthly(let day, let time, _):
      kind = .monthly; self.time = time
      self.day = switch day { case .last: "last"; case .day(let number): String(number) }
    case .interval(let minutes, let window):
      kind = .interval; self.minutes = String(minutes)
      if let window { windowed = true; days = window.days; start = window.start; end = window.end }
    case .once(let at): kind = .once; self.at = at
    case .watch: break
    }
  }

  public var usesZone: Bool { kind != .once && (kind != .interval || windowed) }
  public var crossesMidnight: Bool { kind == .interval && windowed && end < start }

  public mutating func toggle(_ day: Int) {
    days = days.contains(day) ? days.filter { $0 != day } : (days + [day]).sorted()
  }

  public func body() throws(Problem) -> WireValue {
    let zone = zone.trimmingCharacters(in: .whitespaces)
    func finish(_ fields: [String: WireValue]) -> WireValue {
      var dict = fields
      if callMe { dict["delivery"] = .text("call") }
      return .object(dict)
    }
    switch kind {
    case .once:
      return finish(["type": .text("once"), "at": .text(at.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)))])
    case .interval:
      guard let count = Int(minutes.trimmingCharacters(in: .whitespaces)), count >= 5 else { throw Problem(words: "Choose at least 5 minutes.") }
      guard windowed else { return finish(["type": .text("interval"), "minutes": .integer(count)]) }
      guard !days.isEmpty else { throw Problem(words: "Choose at least one day.") }
      guard start != end else { throw Problem(words: "Choose an end time different from the start.") }
      return finish(["type": .text("interval"), "minutes": .integer(count), "days": .list(days.sorted().map(WireValue.integer)), "start": .text(start),
                     "end": .text(end), "timezone": .text(zone)])
    case .daily:
      return finish(["type": .text("daily"), "time": .text(time), "timezone": .text(zone)])
    case .weekly:
      guard !days.isEmpty else { throw Problem(words: "Choose at least one day.") }
      return finish(["type": .text("weekly"), "days": .list(days.sorted().map(WireValue.integer)), "time": .text(time), "timezone": .text(zone)])
    case .monthly:
      return finish(["type": .text("monthly"), "day": day == "last" ? .text("last") : .integer(Int(day) ?? 1), "time": .text(time), "timezone": .text(zone)])
    }
  }

  public func spec() -> ScheduleSpec? { (try? body()).flatMap(ScheduleSpec.init(wire:)) }
}

extension ScheduleSpec {
  public init?(wire: WireValue) {
    guard let data = try? JSONEncoder().encode(wire), let object = try? JSONSerialization.jsonObject(with: data) else { return nil }
    self.init(object)
  }

  var sorted: ScheduleSpec {
    switch self {
    case .weekly(let days, let time, let zone): .weekly(days: days.sorted(), time: time, timezone: zone)
    case .interval(let minutes, .some(let window)):
      .interval(minutes: minutes, window: Window(days: window.days.sorted(), start: window.start, end: window.end, timezone: window.timezone))
    case .once, .interval, .daily, .monthly, .watch: self
    }
  }

  func means(_ other: ScheduleSpec) -> Bool { sorted == other.sorted }
}

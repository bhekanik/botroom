import Foundation

public struct QuietWindow: Equatable, Sendable, Codable {
  public enum Kind: Equatable, Sendable { case daily, weekly, other }

  public static let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
  private static let shortDays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

  public let wire: WireValue

  public init(wire: WireValue) { self.wire = wire }

  public init(from decoder: Decoder) throws { wire = try WireValue(from: decoder) }

  public func encode(to encoder: Encoder) throws { try wire.encode(to: encoder) }

  public static func daily(start: String, end: String, label: String? = nil) -> QuietWindow {
    var fields: [String: WireValue] = ["kind": .text("daily"), "start": .text(start), "end": .text(end)]
    if let label = clean(label) { fields["label"] = .text(label) }
    return QuietWindow(wire: .object(fields))
  }

  public static func weekly(startDay: Int, start: String, endDay: Int, end: String, label: String? = nil) -> QuietWindow {
    var fields: [String: WireValue] = ["kind": .text("weekly"), "startDay": .integer(startDay), "start": .text(start), "endDay": .integer(endDay), "end": .text(end)]
    if let label = clean(label) { fields["label"] = .text(label) }
    return QuietWindow(wire: .object(fields))
  }

  public static func clock(minutes: Int) -> String { String(format: "%02d:%02d", minutes / 60, minutes % 60) }

  private static func clean(_ label: String?) -> String? {
    let held = label?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return held.isEmpty ? nil : String(held.prefix(80))
  }

  public var label: String? { wire["label"]?.text }
  private var start: String? { wire["start"]?.text }
  private var end: String? { wire["end"]?.text }
  private var startDay: Int? { wire["startDay"]?.integer.flatMap { Self.days.indices.contains($0) ? $0 : nil } }
  private var endDay: Int? { wire["endDay"]?.integer.flatMap { Self.days.indices.contains($0) ? $0 : nil } }

  public var kind: Kind {
    guard start != nil, end != nil else { return .other }
    switch wire["kind"]?.text {
    case "daily": return .daily
    case "weekly": return startDay != nil && endDay != nil ? .weekly : .other
    default: return .other
    }
  }

  public var words: String {
    let prefix = label.map { "\($0): " } ?? ""
    switch kind {
    case .daily: return "\(prefix)Daily \(start ?? "")–\(end ?? "")"
    case .weekly: return "\(prefix)\(Self.shortDays[startDay ?? 0]) \(start ?? "")–\(Self.shortDays[endDay ?? 0]) \(end ?? "")"
    case .other: return label ?? "Quiet window this app can’t show"
    }
  }

  public static let presets: [QuietPreset] = [
    QuietPreset(title: "Sleep (22:30–07:00)", window: .daily(start: "22:30", end: "07:00", label: "Sleep")),
    QuietPreset(title: "Family (19:00–21:00)", window: .daily(start: "19:00", end: "21:00", label: "Family time")),
    QuietPreset(title: "Sabbath (Fri 17:00–Sat 19:00)", window: .weekly(startDay: 5, start: "17:00", endDay: 6, end: "19:00", label: "Sabbath")),
  ]
}

public struct QuietPreset: Equatable, Identifiable, Sendable {
  public let title: String
  public let window: QuietWindow
  public var id: String { title }
}

public struct WorkspaceQuietHours: Equatable, Sendable, Decodable {
  public let windows: [QuietWindow]
  public let revision: Int
}

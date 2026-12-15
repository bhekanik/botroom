import Foundation

public struct TrustNumbers: Equatable, Sendable {
  public struct Line: Equatable, Identifiable, Sendable {
    public let label: String
    public let help: String
    public var id: String { label }
  }

  public static let empty = "Not enough decisions yet."
  public let days: Int
  public let lines: [Line]
  public let notes: [String]

  init?(_ metrics: [String: Any]) {
    guard let window = metrics["window"] as? [String: Any], let days = JSON.count(window["days"]), let cards = metrics["cardsPerMarkedReply"] as? [String: Any],
          let wrong = metrics["falsePositives"] as? [String: Any], let dwell = metrics["dwell"] as? [String: Any], let repeats = metrics["repeatAsks"] as? [String: Any] else { return nil }
    self.days = days
    notes = JSON.strings(metrics["notes"])
    func number(_ row: [String: Any], _ key: String) -> Int { JSON.count(row[key]) ?? 0 }
    let approval = JSON.objects(metrics["approval"])
    let decided = approval.reduce(0) { $0 + number($1, "allowed") + number($1, "denied") }
    let marked = number(cards, "markedReplies"), shown = number(repeats, "shown")
    guard marked + decided + shown > 0 else {
      lines = []
      return
    }
    let floor = JSON.number(dwell["floorMs"]) ?? 0
    let repeated = number(repeats, "count")
    lines = [
      Line(label: "Cards per marked reply", help: marked == 0 ? Self.empty
        : "\(Self.count(number(cards, "cards"), "card")) in \(Self.count(marked, "marked reply", "marked replies")) (\(Self.percent(cards["rate"]))). Target: under \(Self.percent(cards["target"]))."),
      Line(label: "Approval rate", help: decided == 0 ? Self.empty
        : approval.map { row in
            let kind = JSON.string(row["kind"]) ?? ""
            return "\(Self.kinds[kind] ?? kind): \(number(row, "allowed")) of \(Self.count(number(row, "allowed") + number(row, "denied"), "decided card")) allowed (\(Self.percent(row["rate"])))"
          }.joined(separator: ". ") + ". No target."),
      Line(label: "False positives", help: number(wrong, "decided") == 0 ? Self.empty
        : "\(number(wrong, "count")) of \(Self.count(number(wrong, "decided"), "decided card")) reversed (\(Self.percent(wrong["rate"]))): \(Self.count(number(wrong, "reversedDenials"), "denial")) allowed again within a day, \(Self.count(number(wrong, "revokedGrants"), "grant")) revoked within 24 hours. Target: under \(Self.percent(wrong["target"]))."),
      Line(label: "Time on a card", help: Self.time(dwell, floor: floor, number)),
      Line(label: "Repeat asks", help: shown == 0 ? Self.empty
        : "\(repeated) of \(Self.count(shown, "card")) asked again for something a grant already covered. Target: 0."
          + (repeated == 0 ? "" : " \(repeated == 1 ? "Card" : "Cards"): \(JSON.strings(repeats["cardIds"]).joined(separator: ", ")).")),
    ]
  }

  private static let kinds = ["shell": "Commands", "connector": "Connectors", "command": "Tools", "agent": "Coding agents", "file": "Files"]

  private static func time(_ dwell: [String: Any], floor: Double, _ number: ([String: Any], String) -> Int) -> String {
    guard number(dwell, "measured") > 0, let median = JSON.number(dwell["medianMs"]) else { return empty }
    let without = number(dwell, "withoutDwell")
    return "Median \(seconds(median)) before deciding. \(number(dwell, "underFloor")) of \(count(number(dwell, "measured"), "card")) decided in under \(seconds(floor)) (\(percent(dwell["shareUnderFloor"])))."
      + (without == 0 ? "" : " \(count(without, "card")) decided without a time.") + " Target: most cards read for at least \(seconds(floor))."
  }

  private static func count(_ n: Int, _ one: String, _ many: String? = nil) -> String { "\(n) \(n == 1 ? one : many ?? "\(one)s")" }
  private static func percent(_ value: Any?) -> String { "\(Int(((JSON.number(value) ?? 0) * 100).rounded()))%" }

  private static func seconds(_ ms: Double) -> String {
    let value = ms >= 10_000 ? (ms / 1000).rounded() : (ms / 100).rounded() / 10
    return "\(value == value.rounded() ? String(Int(value)) : String(value)) seconds"
  }
}

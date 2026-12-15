import Foundation

public struct BotReads: Equatable, Sendable {
  public let reads: Int
  public let lastAt: Date?

  public static let none = BotReads(reads: 0, lastAt: nil)

  public func line(_ what: String, _ day: (Date) -> String) -> String {
    reads == 0 ? "Has not read \(what)" : "Read \(what) in \(counted)\(lastAt.map { ", last \(day($0))" } ?? "")"
  }

  public func evidence(_ what: String, _ day: (Date) -> String) -> String {
    reads == 0 ? "No request from this bot has read \(what) yet." : "\(line(what, day))."
  }

  private var counted: String { "\(reads) \(reads == 1 ? "request" : "requests")" }
}

public struct BotReach: Equatable, Identifiable, Sendable {
  public struct Exit: Equatable, Sendable {
    public let sink: String
    public let destination: String
    public let words: String?

    public var line: String { "\(sink == "net.read" ? "Read from" : "Send to") \(destination)" }
    public var verbLine: String { "\(words.map { "\(Capability.sentence($0)) at" } ?? (sink == "net.read" ? "Read from" : "Send to")) \(destination)" }
  }

  public let botId: String
  public let botName: String
  public let privateData: BotReads
  public let outside: BotReads
  public let exits: [Exit]
  public var id: String { botId }
}

public struct BotCrossing: Equatable, Identifiable, Sendable {
  public let id: Int
  public let text: String
  public let decision: String
  public let at: Date?

  public var outcome: String {
    switch decision {
    case "allowed", "approved", "applied": "Allowed"
    case "denied": "Denied"
    case "blocked": "Blocked"
    case "expired": "Expired"
    case "cancelled": "Cancelled"
    default: decision
    }
  }
}

public struct ComputerBoundary: Equatable, Sendable {
  public let id: String
  public let name: String
  public let boundaries: [String]
  public let verifiedAt: Date?
}

public struct TrustLedger: Equatable, Sendable {
  public let capabilities: [Capability]
  public let unreadable: Int
  public let reach: [BotReach]
  public let numbers: TrustNumbers?
  public let computers: [ComputerBoundary]?
  let audit: [AuditEntry]
  let commandIds: Set<Int>
  let undoable: [String: Bool]
  private let crossings: [String: [BotCrossing]]

  public static let noGrants = "No grants yet. A send to a new place asks first."
  public static let grantsEmpty = "No grants yet."

  public func capabilities(forBot botId: String) -> [Capability] { capabilities.filter { $0.botId == botId || $0.isEveryBot } }
  public func crossings(forBot botId: String) -> [BotCrossing] { Array((crossings[botId] ?? []).prefix(3)) }
  public func reach(forBot botId: String) -> BotReach? { reach.first { $0.botId == botId } }

  func with(_ computers: [ComputerBoundary]?) -> TrustLedger {
    TrustLedger(capabilities: capabilities, unreadable: unreadable, reach: reach, numbers: numbers, computers: computers, audit: audit,
                commandIds: commandIds, undoable: undoable, crossings: crossings)
  }
}

extension TrustLedger {
  static func decode(_ body: Data) -> TrustLedger? {
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any],
          let listed = data["capabilities"] as? [Any], data["audit"] is [Any], data["status"] is [Any] else { return nil }
    let capabilities = listed.compactMap { ($0 as? [String: Any]).flatMap(Capability.init) }
    let audit = JSON.objects(data["audit"])
    func reads(_ value: Any?) -> BotReads {
      let row = value as? [String: Any]
      return BotReads(reads: JSON.count(row?["reads"]) ?? 0, lastAt: JSON.date(row?["lastAt"]))
    }
    let reach = JSON.objects(data["status"]).compactMap { row -> BotReach? in
      guard let id = JSON.string(row["botId"]), let name = JSON.string(row["botName"]) else { return nil }
      let exits = JSON.objects(row["egress"]).compactMap { exit in
        JSON.string(exit["destination"]).map { BotReach.Exit(sink: JSON.string(exit["sink"]) ?? "", destination: $0, words: JSON.string(exit["words"])) }
      }
      return BotReach(botId: id, botName: name, privateData: reads(row["privateData"]), outside: reads(row["untrustedContent"]), exits: exits)
    }
    var crossings: [String: [BotCrossing]] = [:]
    for row in audit where JSON.string(row["kind"]) == "egress" {
      guard let botId = JSON.string(row["botId"]), let id = JSON.count(row["id"]), let text = JSON.string(row["text"]) else { continue }
      crossings[botId, default: []].append(BotCrossing(id: id, text: text, decision: JSON.string(row["decision"]) ?? "", at: JSON.date(row["createdAt"])))
    }
    let standing = JSON.objects(data["standing"])
    let undoable = standing.compactMap { row in JSON.string(row["id"]).map { ($0, row["undoable"] as? Bool == true && JSON.date(row["undoneAt"]) == nil) } }
    return TrustLedger(capabilities: capabilities, unreadable: listed.count - capabilities.count, reach: reach,
                       numbers: (data["metrics"] as? [String: Any]).flatMap(TrustNumbers.init), computers: nil,
                       audit: AuditEntry.trust(data), commandIds: Set(audit.filter { JSON.string($0["kind"]) == "command" }.compactMap { JSON.count($0["id"]) }),
                       undoable: Dictionary(undoable) { first, _ in first }, crossings: crossings)
  }

  static func computers(_ body: Data) -> [ComputerBoundary]? {
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any], data["computers"] is [Any] else { return nil }
    return JSON.objects(data["computers"]).compactMap { row in
      guard let id = JSON.string(row["id"]), let name = JSON.string(row["name"]) else { return nil }
      return ComputerBoundary(id: id, name: name, boundaries: JSON.strings(row["boundaries"]), verifiedAt: JSON.date(row["verifiedAt"]))
    }
  }

  static func madeCapability(_ body: Data) -> Capability? {
    let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
    return ((root?["data"] as? [String: Any])?["capability"] as? [String: Any]).flatMap(Capability.init)
  }
}

import Foundation

public struct RuleAsk: Equatable, Sendable {
  public struct Source: Equatable, Sendable {
    public let chatId: String
    public let entryId: String
  }

  public let text: String
  public let kind: String
  public let quote: String?
  public let source: Source?
  public let decided: Date?

  public init(text: String, kind: String, quote: String? = nil, source: Source?, decided: Date?) {
    self.text = text
    self.kind = kind
    self.quote = quote
    self.source = source
    self.decided = decided
  }

  public var kindWords: String {
    switch kind {
    case "do_not": "Something not to do"
    case "always": "Something to always do"
    case "context": "Background to keep in mind"
    default: "A rule"
    }
  }
}

enum RuleCardParser {
  static func cards(_ data: [String: Any]) -> [DecisionCard] {
    JSON.objects(data["constraintProposals"]).compactMap(card)
  }

  static func card(_ row: [String: Any]) -> DecisionCard? {
    guard let id = JSON.string(row["id"]), let raw = JSON.string(row["status"]) else { return nil }
    guard let text = JSON.string(row["text"]) else { return DecisionCardParser.handOff(row, prefix: "constraint", need: "Needs you to decide a rule") }
    let status: DecisionCard.Status = switch raw {
    case "active": .approved
    case "rejected": .denied
    default: DecisionCard.Status(raw)
    }
    let message = row["message"] as? [String: Any]
    let source = JSON.string(message?["chatId"]).flatMap { chat in JSON.string(message?["entryId"]).map { RuleAsk.Source(chatId: chat, entryId: $0) } }
    let ask = RuleAsk(text: text, kind: JSON.string(row["kind"]) ?? "", quote: JSON.string(row["quote"]), source: source, decided: JSON.date(row["decided"]))
    return DecisionCard(id: "constraint-\(id)", source: .rule, rawId: id, chatId: nil, created: JSON.date(row["created"]), deadline: nil,
                        fingerprint: "", revision: 0, status: status, intent: nil, content: .rule(ask))
  }
}

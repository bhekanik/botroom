import Foundation

public struct BotMention: Decodable, Equatable, Identifiable, Sendable {
  public struct Line: Decodable, Equatable, Sendable {
    public let before: String
    public let after: String
  }
  public let kind: String
  let itemId: String
  public let label: String
  public let editable: Bool
  public let reason: String?
  public let before: String
  public let count: Int
  public let lines: [Line]
  public var id: String { "\(kind):\(itemId)" }

  enum CodingKeys: String, CodingKey { case kind, itemId = "id", label, editable, reason, before, count, lines }

  public static func marks(_ text: String, name: String) -> [(text: String, marked: Bool)] {
    guard !name.isEmpty, let pattern = try? NSRegularExpression(
      pattern: "(?<![\\p{L}\\p{N}_])\(NSRegularExpression.escapedPattern(for: name))(?![\\p{L}\\p{N}_])", options: .caseInsensitive) else { return [(text, false)] }
    let source = text as NSString
    var parts: [(text: String, marked: Bool)] = []
    var last = 0
    for match in pattern.matches(in: text, range: NSRange(location: 0, length: source.length)) {
      if match.range.location > last { parts.append((source.substring(with: NSRange(location: last, length: match.range.location - last)), false)) }
      parts.append((source.substring(with: match.range), true))
      last = match.range.upperBound
    }
    if last < source.length { parts.append((source.substring(from: last), false)) }
    return parts
  }
}

public struct RenamedMentions: Equatable, Sendable {
  public let formerName: String
  public let mentions: [BotMention]
  public var editable: Int { mentions.count(where: \.editable) }
}

struct MentionsApplied: Decodable, Sendable {
  struct Item: Decodable, Equatable, Sendable { let botId: String; let auditId: Int; let revision: Int }
  struct Envelope: Decodable { let data: MentionsApplied }
  let applied: [Item]
  let mentions: [BotMention]

  static func decode(_ body: Data) -> MentionsApplied? { (try? JSONDecoder().decode(Envelope.self, from: body))?.data }
}

struct MentionsRead: Decodable, Sendable {
  struct Envelope: Decodable { let data: MentionsRead }
  let mentions: [BotMention]

  static func decode(_ body: Data) -> MentionsRead? { (try? JSONDecoder().decode(Envelope.self, from: body))?.data }
}

struct MentionsApplyBody: Encodable {
  struct Item: Encodable { let kind: String; let id: String; let before: String }
  let formerName: String
  let items: [Item]
}

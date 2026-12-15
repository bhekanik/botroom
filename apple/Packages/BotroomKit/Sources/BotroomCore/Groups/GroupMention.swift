import Foundation

public struct GroupMention: Equatable, Sendable {
  public let query: String
  public let start: String.Index
  static let limit = 8

  public init?(_ text: String, caret: String.Index) {
    guard caret <= text.endIndex, let match = text[..<caret].firstMatch(of: /(?:^|\s)@([\p{L}\p{N}_ ]{0,40})$/) else { return nil }
    let found = match.1
    if found.first?.isWhitespace == true || found.contains(/\s{2}/) { return nil }
    query = String(found)
    start = text.index(before: found.startIndex)
  }

  public func matches(_ bots: [RosterBot]) -> [RosterBot] {
    let wanted = query.trimmingCharacters(in: .whitespaces).lowercased()
    let ranked = bots.compactMap { bot -> (RosterBot, Int)? in
      let name = bot.name.lowercased()
      if wanted.isEmpty || name.hasPrefix(wanted) { return (bot, 0) }
      return name.split(whereSeparator: \.isWhitespace).contains { $0.hasPrefix(wanted) } ? (bot, 1) : nil
    }
    return ranked.sorted { $0.1 == $1.1 ? $0.0.name.localizedCompare($1.0.name) == .orderedAscending : $0.1 < $1.1 }.prefix(Self.limit).map(\.0)
  }

  public func inserted(_ name: String, into text: String) -> (text: String, caret: String.Index) {
    let head = "\(text[..<start])@\(name) "
    let end = text.index(start, offsetBy: query.count + 1)
    var rest = text[end...]
    if rest.first == " " { rest = rest.dropFirst() }
    let whole = head + rest
    return (whole, whole.index(whole.startIndex, offsetBy: head.count))
  }
}

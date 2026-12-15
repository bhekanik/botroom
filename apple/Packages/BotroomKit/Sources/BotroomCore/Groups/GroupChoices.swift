import Foundation

public struct GroupChoices: Equatable, Sendable {
  public struct Person: Equatable, Identifiable, Sendable {
    public let key: String
    public let name: String
    public let email: String?
    public var id: String { key }
  }
  public struct Bot: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let mine: Bool
    public let sharedWith: Set<String>
  }
  public var people: [Person] = []
  public var bots: [Bot] = []

  public func exposed(bots chosen: [String], to people: [String]) -> [Bot] {
    chosen.compactMap { id in bots.first { $0.id == id } }.filter { $0.mine && !$0.sharedWith.isSuperset(of: people) }
  }

  public static func mentioned(_ content: String, among bots: [(id: String, name: String)]) -> [String] {
    let byLength = bots.sorted { $0.name.count > $1.name.count }
    let mention = /@([\p{L}\p{N}_][\p{L}\p{N}_ .'\-]{0,79})/
    var found: [String] = []
    for match in content.matches(of: mention) {
      if match.range.lowerBound > content.startIndex, isWord(content[content.index(before: match.range.lowerBound)]) { continue }
      let words = match.1.lowercased()
      let bot = byLength.first { candidate in
        let name = candidate.name.lowercased()
        guard !name.isEmpty, words.hasPrefix(name) else { return false }
        return words.dropFirst(name.count).first.map { !isWord($0) } ?? true
      }
      if let bot, !found.contains(bot.id) { found.append(bot.id) }
    }
    return found
  }

  private static func isWord(_ character: Character) -> Bool {
    character.isLetter || character.isNumber || character == "_"
  }
}

extension GroupChoices {
  private struct Workspace: Decodable {
    struct Body: Decodable { let people: [Person]?; let bots: [Bot]; let viewer: Viewer? }
    struct Person: Decodable { let key: String; let name: String; let email: String?; let you: Bool }
    struct Bot: Decodable { let id: String; let name: String; let access: Access? }
    struct Access: Decodable { let mine: Bool; let groupOnly: Bool?; let sharedWith: [Shared]? }
    struct Shared: Decodable { let key: String }
    struct Viewer: Decodable { let owner: Bool? }
    let data: Body
  }

  init?(workspace data: Data) {
    guard let body = try? JSONDecoder().decode(Workspace.self, from: data).data,
          Set((body.people ?? []).map(\.key)).count == (body.people ?? []).count else { return nil }
    people = (body.people ?? []).filter { !$0.you }.map { Person(key: $0.key, name: $0.name, email: $0.email) }
    bots = body.bots.filter { $0.access?.groupOnly != true }.map { bot in
      Bot(id: bot.id, name: bot.name, mine: bot.access?.mine ?? (body.viewer?.owner != false),
          sharedWith: Set((bot.access?.sharedWith ?? []).map(\.key)))
    }
  }
}

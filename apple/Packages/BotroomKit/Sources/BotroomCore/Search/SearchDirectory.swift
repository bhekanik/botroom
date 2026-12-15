import Foundation

public struct SearchDirectory: Equatable, Sendable {
  public let people: [SearchPerson]
  public let formerNames: [String: [String]]
  public let askable: Set<String>

  static func decode(_ body: Data) -> SearchDirectory? {
    struct Envelope: Decodable {
      struct Body: Decodable { let people: [SearchPerson]? }
      let data: Body
    }
    guard let people = try? JSONDecoder().decode(Envelope.self, from: body).data.people ?? [],
          let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any] else { return nil }
    let bots = JSON.objects(data["bots"]).compactMap { bot in JSON.string(bot["id"]).map { ($0, bot) } }
    let chats = JSON.objects(data["chats"]).filter { JSON.string($0["parentId"]) == nil && JSON.string($0["groupId"]) == nil }
    var former: [String: [String]] = [:]
    var askable: Set<String> = []
    for (id, bot) in bots {
      let names = JSON.strings(bot["formerNames"])
      if !names.isEmpty { former[id] = names }
      let access = bot["access"] as? [String: Any]
      let starts = access?["limited"] as? Bool != true && access?["groupOnly"] as? Bool != true
      let sends = chats.contains { JSON.string($0["botId"]) == id && ($0["access"] as? [String: Any])?["canSend"] as? Bool != false }
      if starts || sends { askable.insert(id) }
    }
    return SearchDirectory(people: people, formerNames: former, askable: askable)
  }
}

public enum SearchAsk: Equatable, Sendable {
  case bot(RosterBot, message: String)
  case picking(prefix: String)

  public init?(_ input: String, bots: [RosterBot]) {
    let trimmed = input.drop(while: \.isWhitespace)
    guard trimmed.first == "@" else { return nil }
    let rest = trimmed.dropFirst()
    let lower = rest.lowercased()
    for bot in bots.sorted(by: { $0.name.count > $1.name.count }) {
      let name = bot.name.lowercased()
      guard !name.isEmpty, lower.hasPrefix(name) else { continue }
      let after = rest.dropFirst(name.count)
      guard after.isEmpty || after.first?.isWhitespace == true else { continue }
      self = .bot(bot, message: after.trimmingCharacters(in: .whitespacesAndNewlines))
      return
    }
    self = .picking(prefix: rest.trimmingCharacters(in: .whitespacesAndNewlines))
  }
}

extension SearchStore {
  public func formerName(of bot: RosterBot) -> String? {
    guard !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !SearchTerms.matchesAll(bot.name, query: query) else { return nil }
    return directory?.formerNames[bot.id]?.first { SearchTerms.matchesAll($0, query: query) }
  }

  public func matching(_ bots: [RosterBot], query: String) -> [RosterBot] {
    bots.filter { bot in
      SearchTerms.matchesAll(bot.name, query: query) || (directory?.formerNames[bot.id] ?? []).contains { SearchTerms.matchesAll($0, query: query) }
    }
  }

  public func ask(among bots: [RosterBot]) -> SearchAsk? { filters.isEmpty ? SearchAsk(query, bots: askable(bots)) : nil }

  public func askable(_ bots: [RosterBot]) -> [RosterBot] {
    guard let directory else { return bots }
    return bots.filter { directory.askable.contains($0.id) }
  }
}

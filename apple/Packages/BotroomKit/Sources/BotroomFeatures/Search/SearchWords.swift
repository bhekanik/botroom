import BotroomCore
import BotroomDesign

enum SearchWords {
  static let title = "Search"
  static let menuItem = "Search Botroom…"
  static let placeholder = "Search everything… or @bot to ask"
  static let fieldLabel = "Search what you and your bots have said and made"
  static let askHeading = "Ask directly"
  static let botsHeading = "Bots and groups"
  static let actionsHeading = "Actions"
  static let searching = "Searching…"
  static let rebuilding = "Search is unavailable for a moment; the index is rebuilding."
  static let failed = "Search didn’t load."
  static let nothing = "Nothing matches that"
  static let nothingInBot = "Nothing matches that in this bot"
  static let otherWords = "Try other words."
  static let fewerFilters = "Try fewer filters, or other words."
  static let everyBot = "Search every bot"
  static let clearFilters = "Clear filters"
  static let invitation = "What are you looking for?"
  static let invitationDetail = "Type a few words. Search reads what you and your bots said, decided and made."
  static let opensOnWeb = "Opens on the web"

  static func notAsked(_ bot: String) -> String { "Couldn’t send. Open \(bot) to see its last message, then try again." }
  static func formerly(_ name: String) -> String { "Formerly \(name)" }
  static func find(in bot: String?) -> String { bot.map { "Find in \($0)…" } ?? "Find in Bot…" }
  static func anotherBot(_ bot: String) -> String { "\(bot) has nothing with those words. Another bot might." }

  static func summary(_ results: [SearchResult]) -> String {
    let bots = Set(results.map(\.botId)).count
    let count = results.count >= 20 ? "20 or more" : String(results.count)
    return "\(count) \(results.count == 1 ? "match" : "matches")\(bots > 1 ? " in \(bots) bots" : "")"
  }
}

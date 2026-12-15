import Foundation

public enum AboutYouWords {
  public static let categories: [(id: String, label: String)] = [
    ("basics", "Basics"), ("family", "Family"), ("relationships", "Relationships"), ("health", "Health"), ("faith", "Faith"),
    ("finances", "Money"), ("work", "Work"), ("home", "Home"), ("food", "Food"), ("interests", "Interests"),
    ("preferences", "Likes and dislikes"), ("other", "Other"),
  ]

  public static func label(_ category: String) -> String { categories.first { $0.id == category }?.label ?? "Other" }

  public static func source(_ entry: AboutYouEntry, bot: String?) -> String {
    switch entry.origin {
    case "manual": return "Added by you"
    case "dream": return "Dreaming noticed it, and you said yes"
    case "helper": return "A helper noticed it, and you said yes"
    case "note": return bot.map { "From \($0)’s notes" } ?? "From a bot’s notes"
    default: break
    }
    return bot.map { "From \($0)" } ?? "From a chat"
  }

  public static func why(_ entry: AboutYouEntry, bot: String?, locale: Locale = .current, timeZone: TimeZone = .current) -> [String] {
    func day(_ at: Double) -> String {
      var style = Date.FormatStyle.dateTime.day().month(.abbreviated).year().locale(locale)
      style.timeZone = timeZone
      return Date(timeIntervalSince1970: at / 1000).formatted(style)
    }
    var lines: [String] = []
    switch entry.origin {
    case "manual": lines.append("You added this yourself on \(day(entry.created)).")
    case "dream": lines.append("\(bot ?? "A bot") noticed this while dreaming and asked you. You said it was right on \(day(entry.created)).")
    case "helper":
      lines.append("\(bot ?? "A bot") asked a helper to read something, and the helper noticed this. The bot asked you, and you said it was right on \(day(entry.created)).")
    case "note": lines.append("\(bot ?? "A bot") had this in its own notes and moved it here while dreaming on \(day(entry.created)).")
    case "stated": lines.append("You told \(bot ?? "a bot"), and it saved this while dreaming on \(day(entry.created)).")
    default: lines.append("You told \(bot ?? "a bot") on \(day(entry.created)).")
    }
    if let quote = entry.quote, !quote.isEmpty {
      switch entry.origin {
      case "dream": lines.append("It rests on your words: \(said(quote))")
      case "note": lines.append("The note says: \(said(quote))")
      default: lines.append("You said: \(said(quote))")
      }
    } else if entry.origin == "chat", entry.earlier.isEmpty {
      lines.append("The exact words weren’t kept for this one.")
    }
    if let latest = entry.earlier.first { lines.append("You changed the words on \(day(latest.changedAt)).") }
    return lines + entry.earlier.map { "Before: \(said($0.text))" }
  }

  public static func forgetWarning(_ entry: AboutYouEntry) -> String {
    "\(forgetPreview(entry)) Your bots stop using it and can’t save it again. If you tell them again in other words, they may. Chats that mention it keep what was said, and old backups may still hold it."
  }

  static func forgetPreview(_ entry: AboutYouEntry) -> String {
    var parts = ["the line \(said(entry.text))"]
    if let quote = entry.quote, !quote.isEmpty { parts.append("\(entry.origin == "note" ? "the note’s words" : "your words") \(said(quote))") }
    if !entry.earlier.isEmpty { parts.append("\(entry.earlier.count) earlier \(entry.earlier.count == 1 ? "wording" : "wordings")") }
    let last = parts.removeLast()
    return "Forget removes \(parts.isEmpty ? last : "\(parts.joined(separator: ", ")) and \(last)")."
  }

  private static func said(_ quote: String) -> String { "“\(quote)”" }
}

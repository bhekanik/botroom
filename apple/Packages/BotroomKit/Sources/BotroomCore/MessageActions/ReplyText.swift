import Foundation

public enum ReplyText {
  public static let memoryTitleLimit = 120
  public static let memoryBodyLimit = 8000

  public static func memoryTitle(_ markdown: String) -> String {
    let line = markdown.split(separator: "\n", omittingEmptySubsequences: false).lazy.map { line in
      line.replacing(/^[\s>#*\-+\d.)]+/, with: "").replacing(/[*_`~\[\]]/, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
    }.first { !$0.isEmpty } ?? ""
    guard line.utf16.count > 80 else { return line }
    return trimEnd(prefix(line, 79)) + "…"
  }

  public static func libraryFileName(_ markdown: String) -> String {
    let words = memoryTitle(markdown).replacing(/[^\p{L}\p{N} _\-]+/, with: " ").replacing(/\s+/, with: " ")
    let title = prefix(words.trimmingCharacters(in: .whitespacesAndNewlines), 60)
    return title.utf16.count >= 3 ? "\(title).md" : "reply.md"
  }

  public static func prefix(_ text: String, _ limit: Int) -> String {
    guard text.utf16.count > limit else { return text }
    var end = text.startIndex
    var used = 0
    while end < text.endIndex {
      let next = text.index(after: end)
      used += text[end..<next].utf16.count
      if used > limit { break }
      end = next
    }
    return String(text[..<end])
  }

  private static func trimEnd(_ text: String) -> String {
    String(text.reversed().drop(while: \.isWhitespace).reversed())
  }
}

public enum MessageLink {
  public static func url(_ address: BotroomAddress, botId: String, chatId: String, receivedId: Int?) -> String {
    let card = receivedId.map { "?card=received-\($0)" } ?? ""
    return "\(page(address, botId: botId, chatId: chatId))\(card)"
  }

  public static func receivedId(of message: TranscriptMessage, in receipts: [TranscriptReceipt]) -> Int? {
    receipts.last { $0.message.map { "\($0.entryId)/\($0.messageIndex)" } == message.id }?.id
  }

  private static func page(_ address: BotroomAddress, botId: String, chatId: String) -> String {
    "\(address.originHeader)/b/\(part(botId))/c/\(part(chatId))"
  }

  private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
  private static func part(_ id: String) -> String { id.addingPercentEncoding(withAllowedCharacters: unreserved) ?? id }
}

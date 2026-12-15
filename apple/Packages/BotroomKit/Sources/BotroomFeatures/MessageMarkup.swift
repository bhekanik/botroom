import Foundation
import Textual

enum MessageMarkupPart {
  case text(AttributedString)
  case image(URL, alt: String)
}

@MainActor final class MessageMarkupMemo {
  private var last: (String, [MessageMarkupPart]?)?

  func parts(for markdown: String) -> [MessageMarkupPart]? {
    if let last, last.0 == markdown { return last.1 }
    let result = Self.parse(markdown)
    last = (markdown, result)
    return result
  }

  static func parse(_ markdown: String) -> [MessageMarkupPart]? {
    guard markdown.contains("!["), let parsed = try? AttributedStringMarkdownParser.markdown().attributedString(for: markdown) else { return nil }
    let images = parsed.runs.compactMap { run -> (URL, Range<AttributedString.Index>)? in
      run.imageURL.map { ($0, run.range) }
    }
    guard !images.isEmpty else { return nil }
    var parts: [MessageMarkupPart] = []
    var cursor = parsed.startIndex
    func appendText(until end: AttributedString.Index) {
      guard cursor < end else { return }
      let text = AttributedString(parsed[cursor..<end])
      if !String(text.characters).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { parts.append(.text(text)) }
    }
    for (url, range) in images {
      appendText(until: range.lowerBound)
      parts.append(.image(url, alt: String(parsed[range].characters)))
      cursor = range.upperBound
    }
    appendText(until: parsed.endIndex)
    return parts
  }
}

struct ParsedMessageMarkup: MarkupParser {
  let content: AttributedString
  func attributedString(for input: String) throws -> AttributedString { content }
}

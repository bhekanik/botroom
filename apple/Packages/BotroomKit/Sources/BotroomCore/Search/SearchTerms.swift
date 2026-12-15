import Foundation

public struct SearchTerms: Equatable, Sendable {
  public struct Part: Equatable, Sendable {
    public let text: String
    public let match: Bool
  }

  public let words: [String]
  private static let operators: Set<String> = ["and", "or", "not", "near"]

  public init(_ query: String) {
    var found: [String] = []
    func add(_ word: String) { if !word.isEmpty, !found.contains(word) { found.append(word) } }
    var rest = ""
    var remaining = query.lowercased()[...]
    while let open = remaining.firstIndex(of: "\"") {
      let start = remaining.index(after: open)
      guard let close = remaining[start...].firstIndex(of: "\"") else { break }
      add(Self.split(remaining[start..<close]).filter { $0.count >= 2 }.joined(separator: " "))
      rest += remaining[..<open] + " "
      remaining = remaining[remaining.index(after: close)...]
    }
    rest += remaining
    for word in Self.split(rest[...]) where word.count >= 2 && !Self.operators.contains(word) { add(word) }
    words = found
  }

  public var isEmpty: Bool { words.isEmpty }

  private static func split(_ text: Substring) -> [String] {
    text.split { !($0.isLetter || $0.isNumber || $0 == "_") }.map(String.init)
  }

  private var pattern: NSRegularExpression? {
    guard !words.isEmpty else { return nil }
    let alternatives = words.sorted { $0.count > $1.count }.map(NSRegularExpression.escapedPattern(for:))
    return try? NSRegularExpression(pattern: alternatives.joined(separator: "|"), options: [.caseInsensitive])
  }

  public static func plainText(_ markdown: String) -> String {
    var text = markdown
    for (pattern, template) in [(#"!?\[([^\]]*)\]\([^)]*\)"#, "$1"),
                                (#"(?m)^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)"#, ""),
                                (#"\*\*|__|\*|`"#, ""), (#"\s+"#, " ")] {
      text = text.replacingOccurrences(of: pattern, with: template, options: .regularExpression)
    }
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  public func sentence(in snippet: String) -> String {
    let text = Self.plainText(snippet)
    let ends = try? NSRegularExpression(pattern: #"\S.*?(?:[.!?…]+(?=\s|$)|$)"#)
    let found = ends?.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
      Range(match.range, in: text).map { text[$0].trimmingCharacters(in: .whitespaces) }
    }.filter { !$0.isEmpty } ?? []
    let sentences = found.isEmpty ? [text] : found
    var best = 0
    var score = hits(in: sentences[0])
    for (index, sentence) in sentences.enumerated().dropFirst() {
      let next = hits(in: sentence)
      if next > score { best = index; score = next }
    }
    let picked = sentences[best].replacingOccurrences(of: #"^[-*+]\s+"#, with: "", options: .regularExpression)
    return picked.count < 90 && sentences.indices.contains(best + 1) ? "\(picked) \(sentences[best + 1])" : picked
  }

  private func hits(in sentence: String) -> Int {
    guard let pattern else { return 0 }
    let range = NSRange(sentence.startIndex..., in: sentence)
    return Set(pattern.matches(in: sentence, range: range).compactMap { Range($0.range, in: sentence).map { sentence[$0].lowercased() } }).count
  }

  public func parts(of sentence: String) -> [Part] {
    guard let pattern else { return [Part(text: sentence, match: false)] }
    var parts: [Part] = []
    var at = sentence.startIndex
    for match in pattern.matches(in: sentence, range: NSRange(sentence.startIndex..., in: sentence)) {
      guard let range = Range(match.range, in: sentence) else { continue }
      if range.lowerBound > at { parts.append(Part(text: String(sentence[at..<range.lowerBound]), match: false)) }
      parts.append(Part(text: String(sentence[range]), match: true))
      at = range.upperBound
    }
    if at < sentence.endIndex { parts.append(Part(text: String(sentence[at...]), match: false)) }
    return parts
  }

  public static func matchesAll(_ text: String, query: String) -> Bool {
    let words = query.lowercased().split(whereSeparator: \.isWhitespace)
    let haystack = text.lowercased()
    return words.allSatisfy { haystack.contains($0) }
  }
}

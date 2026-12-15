import Foundation

public struct VoiceReply: Equatable, Sendable {
  public let key: String
  public let text: String
  public init(key: String, text: String) {
    self.key = key
    self.text = text
  }

  public static func replies(_ messages: [TranscriptMessage]) -> [VoiceReply] {
    messages.filter { $0.speaker == .bot && $0.output == nil && $0.failure == nil && !$0.text.isEmpty }.map { VoiceReply(key: $0.id, text: $0.text) }
  }
}

public enum VoiceReplyFeed {
  public static func repliesAfter(_ replies: [VoiceReply], newestSeen: String?, seen: Set<String>) -> [VoiceReply] {
    guard let newestSeen else { return replies.filter { !seen.contains($0.key) } }
    guard let at = replies.firstIndex(where: { $0.key == newestSeen }) else { return [] }
    return replies[(at + 1)...].filter { !seen.contains($0.key) }
  }

  public static func runText(_ replies: [VoiceReply], live: String?, newestSeen: String?, seen: Set<String>) -> String {
    let fresh = repliesAfter(replies, newestSeen: newestSeen, seen: seen).map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) }
    let writing = live?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let last = fresh.last ?? ""
    let parts = !writing.isEmpty && !last.hasPrefix(writing) ? fresh + [writing] : fresh
    return parts.filter { !$0.isEmpty }.joined(separator: "\n\n")
  }

  public static func stableMarkdownPrefix(_ text: String, done: Bool) -> String {
    guard !done else { return text }
    let lines = text.components(separatedBy: "\n")
    var inFence = false
    var fenceStart = -1
    var fenceMarker = ""
    for (idx, line) in lines.enumerated() {
      let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
      if !inFence {
        if trimmed.hasPrefix("```") {
          inFence = true; fenceStart = idx; fenceMarker = "```"
        } else if trimmed.hasPrefix("~~~") {
          inFence = true; fenceStart = idx; fenceMarker = "~~~"
        }
      } else if trimmed.hasPrefix(fenceMarker) {
        inFence = false; fenceStart = -1; fenceMarker = ""
      }
    }
    let active = inFence && fenceStart >= 0 ? Array(lines[0..<fenceStart]) : lines
    var last = active.count - 1
    while last >= 0 && active[last].trimmingCharacters(in: .whitespaces).isEmpty { last -= 1 }
    if last >= 0 && active[last].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
      var tableStart = last
      while tableStart > 0 && active[tableStart - 1].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
        tableStart -= 1
      }
      return active[0..<tableStart].joined(separator: "\n")
    }
    return active.joined(separator: "\n")
  }

  public static func nextSpeech(said: Int, text: String, done: Bool) -> (said: Int, speak: String) {
    let stable = stableMarkdownPrefix(text, done: done)
    let speakable = Array(SpeechText.words(stable).utf16)
    let from = min(said, speakable.count)
    var end = from
    if done {
      end = speakable.count
    } else {
      for index in from..<speakable.count where index + 1 > end && sentenceEnd(speakable, at: index) { end = index + 1 }
    }
    let slice = String(decoding: speakable[from..<end], as: UTF16.self)
    return (end, slice.trimmingCharacters(in: .whitespacesAndNewlines))
  }

  public static func speakableLength(_ text: String) -> Int { SpeechText.words(text).utf16.count }

  private static let enders = Set(".!?…".utf16)
  private static let period = ".".utf16.first!
  private static let newline = "\n".utf16.first!
  private static let abbreviations: Set<String> = ["dr", "mr", "mrs", "ms", "prof", "sr", "jr", "st", "vs", "etc", "e.g", "i.e", "fig", "no"]

  private static func sentenceEnd(_ text: [UTF16.CodeUnit], at index: Int) -> Bool {
    if text[index] == newline { return index + 1 < text.count && text[index + 1] == newline }
    guard enders.contains(text[index]), index + 1 < text.count else { return false }
    guard Unicode.Scalar(text[index + 1])?.properties.isWhitespace == true else { return false }
    if text[index] == period {
      let start = max(0, index - 12)
      let prefix = String(decoding: text[start..<index], as: UTF16.self)
      let token = prefix.split(whereSeparator: { $0.isWhitespace || $0 == "(" }).last.map { String($0).lowercased() } ?? ""
      if abbreviations.contains(token) { return false }
      if !token.isEmpty && token.allSatisfy(\.isNumber) { return false }
    }
    return true
  }
}

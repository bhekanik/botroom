import Testing
@testable import BotroomDesign

@MainActor
@Suite struct CopyTests {
  static let banned = ["chat", "session", "thread", "token", "subagent", "compaction", "new chat"]

  @Test func noSentenceUsesABannedWord() {
    for sentence in Copy.all {
      let words = sentence.lowercased().split { !$0.isLetter }.map(String.init)
      for word in Self.banned where words.contains(word) || sentence.lowercased().contains(" \(word) ") {
        Issue.record("“\(sentence)” uses the banned word “\(word)”")
      }
    }
  }

}

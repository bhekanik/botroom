import Foundation
import Testing
@testable import BotroomCore

@Suite struct SpeechTextTests {
  @Test func markdownIsAdaptedForSpokenListeningWithHeadersCodeAndLinks() {
    #expect(SpeechText.words("# Plan\n\nThis is **bold** and _soft_, with `inline code` and a [link text](https://example.com/a?b=c).") == "Plan.\n\nThis is bold and soft, with inline code and a link text.")
    let codeResult = SpeechText.words("Run this:\n\n```sh\nrm -rf / --no-preserve-root\n```\n\n```js\nfunction greet() { return 1; }\n```\n\nThen wait.")
    #expect(codeResult.contains("Run this:"))
    #expect(codeResult.contains("shell snippet"))
    #expect(codeResult.contains("JavaScript snippet defining greet"))
    #expect(codeResult.contains("Then wait."))
    #expect(!codeResult.contains("{") && !codeResult.contains("}"))

    #expect(SpeechText.words("See https://example.com/very/long/path?token=abc123 and <https://x.test>.") == "See link to example.com and link to x.test.")

    let tableResult = SpeechText.words("- one\n- two\n\n> quoted\n\n| Name | Score |\n|---|---|\n| Alpha | 9 |\n| Beta | — |")
    #expect(tableResult.contains("2-column table with columns Name and Score"))
    #expect(tableResult.contains("Row 1: Name is Alpha, Score is 9."))
    #expect(tableResult.contains("Row 2: Name is Beta, Score is not specified."))

    #expect(SpeechText.words("Hi <b>there</b> ![a cat](http://x/y.png)") == "Hi there a cat")
  }

  @Test func chunksBoundProviderInputWithoutDroppingWordsOrSplittingEmoji() {
    let text = Array(repeating: "A word 👨‍👩‍👧‍👦.", count: 100).joined(separator: " ")
    let chunks = SpeechText.chunks(text, limit: 80)
    #expect(chunks.allSatisfy { $0.utf16.count <= 80 })
    #expect(chunks.joined(separator: " ") == text)
    #expect(SpeechText.chunks(String(repeating: "x", count: 130), limit: 50).map(\.count) == [50, 50, 30])
  }
}

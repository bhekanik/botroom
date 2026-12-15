import Foundation
import Testing
@testable import BotroomCore

@Suite struct ReadAloudTests {
  @Test func piecesEndAtSentencesAndTheFirstIsShort() {
    let text = "One two. Three four! Five six?\n\nSeven eight… nine."
    #expect(SpeechText.pieces(text, first: 20, limit: 30) == ["One two. Three four!", "Five six? Seven eight… nine."])
    let long = String(repeating: "word ", count: 40).trimmingCharacters(in: .whitespaces)
    let pieces = SpeechText.pieces(long, first: 20, limit: 50)
    #expect(pieces.joined(separator: " ") == long && (pieces.first?.count ?? 99) <= 20 && pieces.allSatisfy { $0.count <= 50 })
    #expect(SpeechText.pieces("", first: 10, limit: 10).isEmpty)
  }

  @Test func theWordsAndSpeedsAreTheWebs() {
    var state = ReadAloudState()
    state.apply(.started(messageId: "m", title: "PA"))
    #expect(state.words == "Getting the voice…")
    state.apply(.prepared(chunks: 3, rate: 1))
    state.apply(.playing(chunk: 1))
    #expect(state.words == "Reading · 2 of 3")
    state.apply(.pauseToggled)
    #expect(state.words == "Paused")
    state.apply(.fetching(chunk: 2))
    #expect(state.paused)
    var seen: [Double] = []
    for _ in 0..<6 { state.apply(.rate(state.nextRate)); seen.append(state.rate) }
    #expect(seen == [1.25, 1.5, 1.75, 2, 0.75, 1] && !state.apply(.rate(3)))
    state.apply(.stopped(clearError: true))
    state.apply(.prepared(chunks: 1, rate: 1))
    #expect(state.words == "" && !state.isActive)
  }

  @Test func onlyAReplyThatArrivesInTheOpenConversationIsRead() {
    func reply(_ id: String) -> TranscriptMessage { TranscriptMessage(id: id, entryId: id, speaker: .bot, text: "Reply \(id)") }
    let person = TranscriptMessage(id: "p", entryId: "p", speaker: .person, text: "Hello")
    let failure = TranscriptMessage(id: "f", entryId: "f", speaker: .bot, text: "", failure: "No")
    var auto = AutoRead()
    #expect(auto.next([reply("1"), person], chatId: "a") == nil)
    #expect(auto.next([reply("1"), person, failure], chatId: "a") == nil)
    #expect(auto.next([reply("1"), person, reply("2"), reply("3")], chatId: "a")?.id == "3")
    #expect(auto.next([reply("0"), reply("1"), reply("2"), reply("3")], chatId: "a") == nil)
    #expect(auto.next([reply("9")], chatId: "b") == nil)
    #expect(auto.next([reply("1"), reply("2"), reply("3"), reply("4")], chatId: "a") == nil)
    #expect(auto.next([reply("7"), reply("8")], chatId: "a") == nil)
  }
}

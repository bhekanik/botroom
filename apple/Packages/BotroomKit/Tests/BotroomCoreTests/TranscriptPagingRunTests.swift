import Foundation
import Testing
@testable import BotroomCore

struct TranscriptPagingRunTests {
  private static func input(_ id: Int, run: String, continues: Bool = false) -> String {
    #"{"id":\#(id),"kind":"botroom.input","data":{"runId":"\#(run)"\#(continues ? #","continues":true"# : "")},"model":[{"role":"user","content":"Plan my week"}]}"#
  }
  private static func failed(_ id: Int) -> String {
    #"{"id":\#(id),"kind":"pi.assistant","model":[{"role":"assistant","content":[],"stopReason":"error","errorMessage":"402","failure":{"kind":"credits","text":"OpenAI credits ran out"}}]}"#
  }
  private static func page(_ entries: [String], ids: ClosedRange<Int>, start: Int, total: Int) throws -> TranscriptPage {
    let body = #"{"data":{"entries":[\#(entries.joined(separator: ","))],"window":{"start":\#(start),"total":\#(total),"firstId":\#(ids.lowerBound),"lastId":\#(ids.upperBound),"hasEarlier":\#(start > 0),"hasLater":false}},"meta":{"requestId":"r"}}"#
    return try #require(TranscriptPage.decode(Data(body.utf8)))
  }
  private static func merged(_ held: TranscriptWindow, _ page: TranscriptPage, _ cursor: TranscriptCursor) throws -> TranscriptWindow {
    guard case .merged(let next) = held.merge(page, cursor: cursor) else { throw CancellationError() }
    return next
  }

  @Test func aFailureThatArrivesAfterItsQuestionKnowsItsRun() throws {
    let asked = TranscriptWindow(page: try Self.page([Self.input(1, run: "a")], ids: 1...1, start: 0, total: 1))
    let next = try Self.merged(asked, Self.page([Self.failed(2)], ids: 2...2, start: 1, total: 2), .after("1"))
    #expect(next.messages.last?.failure == "OpenAI credits ran out")
    #expect(next.messages.last?.runId == "a")
  }

  @Test func aFailureInALaterSliceTakesThatSlicesRun() throws {
    var window = TranscriptWindow(page: try Self.page([Self.input(1, run: "a")], ids: 1...1, start: 0, total: 1))
    window = try Self.merged(window, Self.page([Self.input(2, run: "b", continues: true)], ids: 2...2, start: 1, total: 2), .after("1"))
    window = try Self.merged(window, Self.page([Self.failed(3)], ids: 3...3, start: 2, total: 3), .after("2"))
    #expect(window.messages.map(\.runId) == ["a", "b"])
  }

  @Test func anEarlierPageGivesTheRunToTheMessagesBelowIt() throws {
    let tail = TranscriptWindow(page: try Self.page([Self.failed(2), Self.input(3, run: "c")], ids: 2...3, start: 1, total: 3))
    #expect(tail.messages.first?.runId == nil)
    let next = try Self.merged(tail, Self.page([Self.input(1, run: "a")], ids: 1...1, start: 0, total: 3), .before("2"))
    #expect(next.messages.map(\.runId) == ["a", "a", "c"])
  }

  @Test func aChatSavedInPagesOpensWithItsRuns() throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    let cache = TranscriptCache(directory: folder)
    let pages = try [Self.page([Self.input(1, run: "a")], ids: 1...1, start: 0, total: 1), Self.page([Self.failed(2)], ids: 2...2, start: 1, total: 2)]
    #expect(cache.save(pages, chatId: "chat"))
    #expect(cache.load(chatId: "chat")?.window.messages.last?.runId == "a")
  }
}

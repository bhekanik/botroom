import Foundation
import Testing
@testable import BotroomCore

@Suite struct SearchSetupMarkTests {
  private func page(_ entries: String) throws -> TranscriptPage {
    try #require(TranscriptPage.decode(Data(#"{"data":{"entries":[\#(entries)],"window":{"start":0,"total":3,"hasEarlier":false,"hasLater":false}},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8)))
  }

  private func result(_ id: Int, _ call: String, _ text: String, at: Int, run: String = "run-1") -> String {
    let quoted = String(data: try! JSONEncoder().encode(text), encoding: .utf8)!
    return #"{"id":\#(id),"data":{"runId":"\#(run)"},"model":[{"role":"toolResult","toolCallId":"\#(call)","timestamp":\#(at),"content":[{"type":"text","text":\#(quoted)}]}]}"#
  }

  @Test func aSearchWithNoKeyMarksItsRunOnceAndSaysWhetherItResumes() throws {
    let found = try page([
      #"{"id":1,"data":{"runId":"run-1"},"model":[{"role":"assistant","timestamp":1000,"content":[{"type":"toolCall","id":"c1","name":"web_search"},{"type":"toolCall","id":"c2","name":"web_search"}]}]}"#,
      result(2, "c1", #"{"status":"no_key"}"#, at: 2000),
      result(3, "c2", #"{"status":"no_key","resumable":true}"#, at: 3000),
    ].joined(separator: ","))
    #expect(found.messages.isEmpty, "A mark is not a message.")
    #expect(found.searchSetups == [SearchSetupMark(id: "run-1", at: Date(timeIntervalSince1970: 2), resumable: true)])
  }

  @Test func onlyASearchThatFoundNoKeyIsMarked() throws {
    let found = try page([
      #"{"id":1,"data":{"runId":"run-1"},"model":[{"role":"assistant","timestamp":1000,"content":[{"type":"toolCall","id":"c1","name":"web_search"},{"type":"toolCall","id":"c2","name":"mail_search"}]}]}"#,
      result(2, "c1", #"{"status":"ok","results":[]}"#, at: 2000),
      result(3, "c2", #"{"status":"no_key"}"#, at: 3000),
    ].joined(separator: ","))
    #expect(found.searchSetups == nil)
  }

  @Test func aResultOnALaterPageIsMarkedAndMarksJoinByRun() throws {
    let call = try page(#"{"id":1,"data":{"runId":"run-1"},"model":[{"role":"assistant","timestamp":1000,"content":[{"type":"toolCall","id":"c1","name":"web_search"}]}]}"#)
    let answer = try page(result(2, "c1", #"{"status":"no_key","resumable":false}"#, at: 2000) + "," + result(3, "c9", #"{"status":"no_key","resumable":true}"#, at: 4000, run: "run-2"))
    #expect(call.searchSetups == nil)
    let held = [SearchSetupMark(id: "run-1", at: Date(timeIntervalSince1970: 5), resumable: true)]
    #expect(SearchSetupMark.joined(held, answer.searchSetups ?? []) == [
      SearchSetupMark(id: "run-1", at: Date(timeIntervalSince1970: 2), resumable: true),
      SearchSetupMark(id: "run-2", at: Date(timeIntervalSince1970: 4), resumable: true),
    ])
  }

  @Test func aMarkIsASlotAtItsTimeAndNoneBeforeTheWindow() {
    let marks = [SearchSetupMark(id: "run-1", at: Date(timeIntervalSince1970: 2), resumable: false),
                 SearchSetupMark(id: "run-2", at: Date(timeIntervalSince1970: 9), resumable: true)]
    #expect(SearchSetupMark.slots(marks, notBefore: Date(timeIntervalSince1970: 5)) == [CardSlot(id: "search-setup-run-2", at: Date(timeIntervalSince1970: 9))])
    #expect(SearchSetupMark.mark(slot: "search-setup-run-2", in: marks) == marks[1])
    #expect(SearchSetupMark.mark(slot: "card-run-2", in: marks) == nil)
  }

  @Test func theCardSaysWhatTheWebSays() throws {
    let off = try #require(ServiceEnvelope<WebSearchSettings>.decode(Data(String(decoding: ServiceFixtures.search().body, as: UTF8.self).utf8)))
    let on = try #require(ServiceEnvelope<WebSearchSettings>.decode(Data(String(decoding: ServiceFixtures.search(last4: "abcd").body, as: UTF8.self).utf8)))
    #expect(SearchSetupCard.state(nil, failed: false, resumable: true) == .loading)
    #expect(SearchSetupCard.state(nil, failed: true, resumable: true) == .failed)
    #expect(SearchSetupCard.state(on, failed: false, resumable: true) == .ready("Web search is set up. Botroom resumes this request if it is still eligible."))
    #expect(SearchSetupCard.state(on, failed: false, resumable: false) == .ready("Web search is set up. This request does not resume automatically. Ask again to search."))
    #expect(SearchSetupCard.state(off, failed: false, resumable: true) == .needed(
      intro: "Your account has no search provider yet. Tavily is the default: free.",
      resumes: "After you add the key, Botroom resumes this request once if it is still eligible. You do not need to ask again."))
    #expect(SearchSetupCard.state(off, failed: false, resumable: false) == .needed(intro: "Your account has no search provider yet. Tavily is the default: free.", resumes: nil))
  }
}

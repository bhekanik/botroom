import Foundation
import Testing
@testable import BotroomCore

@Suite struct TranscriptContentTests {
  @Test func outputsKeepCallOrderWithoutInventingMessages() throws {
    let page = try decode(result: #"{"shown":true,"title":"Weekend plan","bytes":30}"#)
    #expect(page.messages.map(\.text) == ["Here is the plan.", "Weekend plan"])
    let output = try #require(page.messages.last)
    #expect(output.output?.kind == .html)
    #expect(output.reference == nil)
    #expect(output.id == "1/0/output-card-1")
    #expect(output.entryId == "1")
    #expect(page.messages.first?.media == ["https://images.example.com/photo.png": "signed"])
  }

  @Test(arguments: [#"{"shown":false,"title":"No"}"#, #"{"title":"Pending"}"#, "not json"])
  func absentOrRefusedOutputsDoNotCreateRows(result: String) throws {
    #expect(try decode(result: result).messages.map(\.text) == ["Here is the plan."])
  }

  @Test func failedAndUnmatchedResultsCannotAuthorizeAVisibleOutput() throws {
    #expect(try decode(result: #"{"shown":true,"title":"Refused"}"#, isError: true).messages.count == 1)
    #expect(try decode(result: #"{"shown":true,"title":"Other call"}"#, resultId: "other").messages.count == 1)
  }

  @Test func publishedPagesUseTheAcceptedResultAndRejectExecutableLinks() throws {
    let page = try decode(result: #"{"status":"published","id":"0123456789abcdef0123456789abcdef","title":"Weekend","link":"https://pages.example.com/p/plan"}"#, name: "publish_page")
    #expect(page.messages.last?.output?.kind == .page)
    #expect(page.messages.last?.output?.link?.host == "pages.example.com")
    #expect(page.messages.last?.output?.page == "0123456789abcdef0123456789abcdef")
    let unsafe = try decode(result: #"{"status":"published","id":"0123456789abcdef0123456789abcdef","title":"Weekend","link":"javascript:alert(1)"}"#, name: "publish_page")
    #expect(unsafe.messages.count == 1)
  }

  @Test func savedFilesRequireAConfirmedDelivery() throws {
    let receipt = #"{"deliveredArtifactId":"31201c53-c935-4ef7-a88c-d04c077690e4"}"#
    let sent = try decode(result: receipt, name: "save_to_library")
    #expect(sent.messages.last?.output?.kind == .file)
    #expect(try decode(result: receipt, name: "save_to_library", isError: true).messages.count == 1)
    #expect(try decode(result: #"{"saved":true}"#, name: "save_to_library").messages.count == 1)
  }

  private func decode(result: String, name: String = "show_html", isError: Bool = false, resultId: String = "card-1") throws -> TranscriptPage {
    let envelope: [String: Any] = ["data": ["entries": [
      ["id": 1, "journalEntryId": "message-card", "media": ["https://images.example.com/photo.png": "signed"], "model": [
        ["role": "assistant", "content": [["type": "text", "text": "Here is the plan."],
          ["type": "toolCall", "id": "card-1", "name": name, "arguments": ["title": "Not the result"]]]]]],
      ["id": 2, "model": [["role": "toolResult", "toolCallId": resultId, "isError": isError, "content": [["type": "text", "text": result]]]]]
    ], "window": ["start": 0, "total": 2, "firstId": 1, "lastId": 2, "hasEarlier": false, "hasLater": false]], "meta": ["requestId": "fixture", "contractVersion": "1"]]
    return try #require(TranscriptPage.decode(JSONSerialization.data(withJSONObject: envelope)))
  }
}

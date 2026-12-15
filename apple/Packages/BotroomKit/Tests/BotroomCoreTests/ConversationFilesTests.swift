import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ConversationFilesTests {
  private let workspace = "GET /api/v1/workspace", removal = "POST /api/v1/chats/c1/attachments/f1/delete"

  private func page(_ status: String = "linked") -> ScriptedServer.Reply {
    .result(HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"attachments":[{"id":"f1","chatId":"c1","name":"lease.pdf","mime":"application/pdf","status":"\#(status)"},{"id":"f2","chatId":"c2","name":"other.txt","status":"ready"}]},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8)))
  }

  private func store(_ server: ScriptedServer, _ desk: RecordDesk = RecordDesk()) -> ConversationFilesStore {
    ConversationFilesStore(chatId: "c1", address: CardFixtures.address, cookie: "tok", http: server, isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  @Test func onlyLivePDFsCanOpenInQuickLook() {
    let file = ConversationFile(id: "a", name: "Train", status: "ready", mime: "application/pdf")
    let original = OpenedFile(name: "Train", data: Data("%PDF-1.4".utf8))
    #expect(file.previewPDF(original) == OpenedFile(name: "Train.pdf", data: original.data))
    #expect(file.previewPDF(OpenedFile(name: "Train", data: Data("Bad upload".utf8))) == nil)
    let named = ConversationFile(id: "b", name: "Train.PDF", status: "linked", mime: "application/octet-stream")
    #expect(named.canPreviewPDF)
    #expect(!ConversationFile(id: "b", name: "Train.PDF", status: "deleted", mime: "application/pdf").canPreviewPDF)
    #expect(!ConversationFile(id: "c", name: "Train.pdf.html", status: "linked", mime: "text/html").canPreviewPDF)
  }

  @Test func onlyThisConversationsFilesAreListedAndADeletionIsConfirmed() async throws {
    let server = ScriptedServer(), files = store(server)
    server.on(workspace, page(), page("deleted"))
    server.on(removal, RecordWorld.done)
    await files.refresh()
    let file = try #require(files.files?.first)
    #expect(files.files?.map(\.name) == ["lease.pdf"] && file.isLive)
    #expect(await files.delete(file) == .done)
    #expect(files.files?.first?.status == "deleted" && files.deleting == nil)
  }

  @Test func aLostDeletionIsReadBackAndNotSentAgain() async throws {
    let server = ScriptedServer(), files = store(server)
    server.on(workspace, page(), page("deleted"))
    server.on(removal, .failure(.unreachable))
    await files.refresh()
    let file = try #require(files.files?.first)
    #expect(await files.delete(file) == .done)
    #expect(await files.delete(file) == .done)
    #expect(server.requests(removal).count == 1)
  }

  @Test func aDeletionThatCannotBeConfirmedReadsBeforeItIsSentAgain() async throws {
    let server = ScriptedServer(), files = store(server)
    server.on(workspace, page(), .failure(.unreachable), .failure(.unreachable), page("deleted"))
    server.on(removal, .failure(.unreachable))
    await files.refresh()
    let file = try #require(files.files?.first)
    #expect(await files.delete(file) == .refused(ConversationFilesStore.unconfirmed))
    #expect(await files.delete(file) == .done)
    #expect(server.requests(removal).count == 1)
  }

  @Test func aRefusalKeepsItsWordsAndSignOutEndsTheSession() async throws {
    let server = ScriptedServer(), desk = RecordDesk(), files = store(server, desk)
    server.on(workspace, page())
    server.on(removal, RecordWorld.refused("Chat not found.", status: 403, code: "operation_denied"), RecordWorld.refused("Sign in again.", status: 401, code: "auth_required"))
    await files.refresh()
    let file = try #require(files.files?.first)
    #expect(await files.delete(file) == .refused("Chat not found."))
    #expect(await files.delete(file) == .dropped)
    #expect(desk.ended)
  }
}

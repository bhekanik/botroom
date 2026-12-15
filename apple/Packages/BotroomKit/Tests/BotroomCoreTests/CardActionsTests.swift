import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct CardActionsTests {
  private let address = CardFixtures.address
  private let pages = "GET /api/v1/pages", make = "POST /api/v1/chats/c1/pages", transcript = "GET /api/v1/chats/c1/transcript"

  private func list(_ call: String?, status: String? = nil) -> ScriptedServer.Reply {
    let row = LibraryFixture.page(removed: status).replacingOccurrences(of: #""fromCall":null"#, with: #""fromCall":\#(call.map { "\"\($0)\"" } ?? "null")"#)
    return .result(LibraryFixture.pages([row]))
  }

  private func library(_ server: ScriptedServer, _ desk: RecordDesk = RecordDesk()) -> BotLibraryStore {
    BotLibraryStore(botId: "b", address: address, cookie: "tok", http: server, context: { "ctx" }, isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  private let made = ScriptedServer.Reply.result(HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"page":\#(LibraryFixture.page())},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8)))

  @Test func aPageMadeFromACardIsFoundByItsCall() async throws {
    let server = ScriptedServer(), library = library(server)
    server.on(pages, list(nil), list("card-1"))
    server.on(make, made)
    #expect(await library.makePage(chatId: "c1", callId: "card-1") == .done)
    let body = server.json(try #require(server.requests(make).first))
    #expect(body["callId"] as? String == "card-1" && body["context"] as? String == "ctx")
    #expect(library.page(fromCall: "card-1")?.title == "Weekend" && library.makingPage == nil)
    #expect(await library.makePage(chatId: "c1", callId: "card-1") == .done)
    #expect(server.requests(make).count == 1)
  }

  @Test func aLostReplyIsReadBackAndARefusalShowsUnderItsCard() async {
    let server = ScriptedServer(), first = library(server)
    server.on(pages, list(nil), list("card-1"))
    server.on(make, .failure(.unreachable))
    #expect(await first.makePage(chatId: "c1", callId: "card-1") == .done)
    #expect(server.requests(make).count == 1 && first.cardProblems.isEmpty)
    let other = ScriptedServer(), second = library(other)
    other.on(pages, list(nil))
    other.on(make, RecordWorld.refused("Pages are off for this bot."))
    #expect(await second.makePage(chatId: "c1", callId: "card-1") == .refused("Pages are off for this bot."))
    #expect(second.cardProblems["card-1"] == "Couldn’t make a page. Pages are off for this bot.")
  }

  @Test func anUnconfirmedPageReadsFirstOnTheNextPress() async {
    let server = ScriptedServer(), library = library(server)
    server.on(pages, list(nil), .failure(.unreachable), .failure(.unreachable), list("card-1"))
    server.on(make, .failure(.unreachable))
    #expect(await library.makePage(chatId: "c1", callId: "card-1") == .refused(BotLibraryStore.unconfirmedPage))
    #expect(await library.makePage(chatId: "c1", callId: "card-1") == .done)
    #expect(server.requests(make).count == 1)
  }

  @Test func aDeletedPageIsNotUnderItsCardAndSignOutEndsTheSession() async {
    let server = ScriptedServer(), desk = RecordDesk(), library = library(server, desk)
    server.on(pages, list("card-1", status: "deleted"))
    server.on(make, RecordWorld.refused("Sign in again.", status: 401, code: "auth_required"))
    #expect(await library.makePage(chatId: "c1", callId: "card-1") == .dropped)
    #expect(desk.ended && library.page(fromCall: "card-1") == nil)
  }

  @Test func theSourceIsTheCallsOwnHTMLAndASavedCopyCannotReachTheNetwork() async throws {
    let server = ScriptedServer(), desk = RecordDesk()
    let outputs = BotOutputs(address: address, cookie: "tok", http: server, isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
    server.on(transcript, .result(HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"entries":[{"id":4,"model":[{"role":"assistant","content":[{"type":"toolCall","id":"other","name":"show_html","arguments":{"title":"X","html":"<p>x</p>"}},{"type":"toolCall","id":"card-1","name":"show_html","arguments":{"title":" Six stays! ","html":"<h1>Stays</h1>"}}]}]},{"id":5,"model":[{"role":"toolResult","toolCallId":"card-1","scriptless":true,"content":[]}]}],"window":{}}}"#.utf8))))
    guard case .value(let source) = await outputs.cardSource(chatId: "c1", entryId: "4", callId: "card-1") else { Issue.record("No source."); return }
    #expect(source == CardSource(title: "Six stays!", html: "<h1>Stays</h1>", scripts: false))
    #expect(source.fileName == "Six stays.html" && CardSource(title: "!", html: "", scripts: true).fileName == "card.html")
    #expect(source.document == "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'\">\n<h1>Stays</h1>")
    #expect(CardSource(title: "A", html: "", scripts: true).document.contains("script-src 'unsafe-inline'"))
    #expect(server.requests(transcript).first?.url?.query()?.contains("entry=4") == true)
    #expect(await outputs.cardSource(chatId: "c1", entryId: "4", callId: "gone") == .failed(BotOutputs.sourceFailed))
  }

  @Test func aSavedCardKeepsTheCardsNameAndDocument() async throws {
    let http = ScriptedCommands(), card = CardSource(title: "Six stays", html: "<h1>Stays</h1>", scripts: true)
    let post = "POST /api/v1/chats/c1/library"
    http.replies[post] = [ScriptedCommands.ok(201, #"{"data":{"id":"a1","name":"Six stays.html","replayed":false},\#(ScriptedCommands.meta)}"#)]
    let saves = ReplySaveStore(botId: "b", chatId: "c1", address: address, cookie: "c", http: http)
    let message = TranscriptMessage(id: "4/0/output-card-1", entryId: "4", speaker: .bot, text: "Six stays")
    #expect(await saves.saveToLibrary(message, card: card) == .saved("Six stays.html"))
    let data = try #require(http.bodies(post).first)
    let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    #expect(body["entryId"] as? Int == 4 && body["text"] as? String == card.document && body["name"] as? String == "Six stays.html")
  }
}

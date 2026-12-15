import CryptoKit
import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ReplySaveTests {
  nonisolated private static let reply = TranscriptMessage(id: "41/0", entryId: "41", speaker: .bot, text: "# Stay A\n\nBest of six.", runId: "run-1")
  nonisolated private static let libraryPost = "POST /api/v1/chats/10779.0/library"
  nonisolated private static let libraryRead = "GET /api/v1/bots/bot-1/library"
  nonisolated private static let memoryPost = "POST /api/v1/chats/10779.0/knowledge/notes"
  nonisolated private static let memoryRead = "GET /api/v1/chats/10779.0/knowledge"

  private func store(_ http: any HTTPClient, current: @escaping @MainActor () -> Bool = { true },
                     signedOut: @escaping @MainActor () -> Void = {}) -> ReplySaveStore {
    ReplySaveStore(botId: "bot-1", chatId: "10779.0", address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c", http: http,
                   isCurrent: current, onSignedOut: signedOut)
  }
  nonisolated private static func ok(_ data: String, status: Int = 200) -> Result<HTTPResult, TransportFailure> {
    ScriptedCommands.ok(status, #"{"data":\#(data),\#(ScriptedCommands.meta)}"#)
  }
  nonisolated private static let savedFile = ok(#"{"id":"a1","name":"Stay A.md","replayed":false}"#, status: 201)
  nonisolated private static let hash = SHA256.hash(data: Data(reply.text.utf8)).map { String(format: "%02x", $0) }.joined()
  nonisolated private static func files(entry: String? = nil, hash: String = hash, mine: Bool = true) -> Result<HTTPResult, TransportFailure> {
    ok(#"{"artifacts":[{"id":"a1","jobId":"saved:a1","name":"Stay A.md","bytes":22,"created":1,"chatId":"10779.0","kind":"saved","hash":"\#(hash)"\#(entry.map { #","inputEntryId":"\#($0)""# } ?? ""),"mine":\#(mine)}]}"#)
  }
  nonisolated private static let noFiles = ok(#"{"artifacts":[]}"#)
  nonisolated private static let note = ##"{"id":"n1","title":"Stay A","body":"# Stay A\n\nBest of six.","type":"fact","tags":[],"links":[],"claim":"observation","confidence":1,"sensitivity":"ordinary","revision":1,"scope":"private","observed":"now","editable":true,"sources":[],"citation":"knowledge:n1@1"}"##
  private func body(_ http: ScriptedCommands, _ route: String, _ index: Int = 0) throws -> [String: Any] {
    let bodies = http.bodies(route)
    try #require(bodies.indices.contains(index))
    return try #require(JSONSerialization.jsonObject(with: bodies[index]) as? [String: Any])
  }

  @Test func aSaveToTheLibraryNamesTheFileTheWayTheWebDoes() async throws {
    let http = ScriptedCommands()
    http.replies[Self.libraryPost] = [Self.savedFile]
    #expect(await store(http).saveToLibrary(Self.reply) == .saved("Stay A.md"))
    let sent = try body(http, Self.libraryPost)
    #expect(sent["entryId"] as? Int == 41 && sent["name"] as? String == "Stay A.md" && sent["text"] as? String == Self.reply.text)
    #expect((sent["operationId"] as? String).flatMap(UUID.init(uuidString:)) != nil)
  }

  @Test func aLostLibrarySaveIsReadBackAndNotSentAgain() async {
    let http = ScriptedCommands()
    http.replies[Self.libraryRead] = [Self.files()]
    #expect(await store(http).saveToLibrary(Self.reply) == .saved("Stay A.md"))
    #expect(http.count(Self.libraryPost) == 1)
  }

  @Test(arguments: [files(entry: "40"), files(hash: "00"), files(mine: false), noFiles])
  func anotherFileDoesNotCountAsThisSave(_ list: Result<HTTPResult, TransportFailure>) async {
    let http = ScriptedCommands()
    http.replies[Self.libraryRead] = [list]
    #expect(await store(http).saveToLibrary(Self.reply) == .failed(ReplySaveStore.couldNotConnect))
  }

  @Test func tryAgainReadsBackFirstAndKeepsItsOperation() async throws {
    let http = ScriptedCommands(), store = store(http)
    http.replies[Self.libraryRead] = [Self.noFiles]
    #expect(await store.saveToLibrary(Self.reply) == .failed(ReplySaveStore.couldNotConnect))
    http.replies[Self.libraryRead] = [Self.noFiles]
    http.replies[Self.libraryPost] = [Self.savedFile]
    #expect(await store.saveToLibrary(Self.reply) == .saved("Stay A.md"))
    #expect(try body(http, Self.libraryPost)["operationId"] as? String == (try body(http, Self.libraryPost, 1)["operationId"] as? String))
    http.replies[Self.libraryPost] = [Self.savedFile]
    _ = await store.saveToLibrary(Self.reply)
    #expect(try body(http, Self.libraryPost)["operationId"] as? String != (try body(http, Self.libraryPost, 2)["operationId"] as? String))
  }

  @Test func anUnreadableResultIsCheckedBeforeAnythingIsSent() async {
    let http = ScriptedCommands(), store = store(http)
    #expect(await store.saveToLibrary(Self.reply) == .failed(ReplySaveStore.couldNotConfirm))
    #expect(await store.saveToLibrary(Self.reply) == .failed(ReplySaveStore.couldNotConfirm))
    http.replies[Self.libraryRead] = [Self.files()]
    #expect(await store.saveToLibrary(Self.reply) == .saved("Stay A.md"))
    #expect(http.count(Self.libraryPost) == 1)
  }

  @Test func aRefusedSaveKeepsTheServersWords() async {
    let http = ScriptedCommands(), store = store(http)
    http.replies[Self.libraryPost] = [ScriptedCommands.ok(400, #"{"error":{"code":"invalid_input","reason":"library_full","message":"Remove some first."}}"#),
                                      ScriptedCommands.error(400, "invalid_input", "That is too large to save (256 KB at most).")]
    #expect(await store.saveToLibrary(Self.reply) == .libraryFull("Remove some first."))
    #expect(await store.saveToLibrary(Self.reply) == .failed("That is too large to save (256 KB at most)."))
    #expect(http.count(Self.libraryRead) == 0)
  }

  @Test func aMemoryKeepsItsSourceAndItsOwnWords() async throws {
    let http = ScriptedCommands()
    http.replies[Self.memoryPost] = [Self.ok(Self.note)]
    #expect(await store(http).saveMemory(Self.reply, title: " Stay A ", body: Self.reply.text) == .saved("Stay A"))
    let sent = try body(http, Self.memoryPost)
    #expect((sent["source"] as? [String: Any])?["entryId"] as? Int == 41)
    let note = try #require(sent["note"] as? [String: Any])
    #expect(note["title"] as? String == "Stay A" && note["body"] as? String == Self.reply.text && note["type"] as? String == "fact")
  }

  @Test func aLostMemoryIsReadBackAndNotSentAgain() async {
    let http = ScriptedCommands()
    http.replies[Self.memoryRead] = [Self.ok(#"{"notes":[\#(Self.note)]}"#)]
    #expect(await store(http).saveMemory(Self.reply, title: "Stay A", body: Self.reply.text) == .saved("Stay A"))
    #expect(http.count(Self.memoryPost) == 1)
  }

  @Test func aReplyAlreadyRememberedSaysWhereToEditIt() async {
    let http = ScriptedCommands()
    http.replies[Self.memoryPost] = [ScriptedCommands.error(400, "invalid_input", "Existing knowledge n1; read and extend with its revision.")]
    #expect(await store(http).saveMemory(Self.reply, title: "Stay A", body: "x") == .alreadyRemembered(ReplySaveStore.alreadyRemembered))
  }

  @Test func anEndedSignInStopsTheSaveAndItsReadBack() async {
    let http = ScriptedCommands()
    var ended = 0
    let first = store(http, current: { ended == 0 }, signedOut: { ended += 1 })
    http.replies[Self.libraryPost] = [ScriptedCommands.error(401, "auth_required")]
    #expect(await first.saveToLibrary(Self.reply) == .dropped)
    #expect(ended == 1 && http.count(Self.libraryRead) == 0)
    #expect(await first.saveToLibrary(Self.reply) == .dropped)
    #expect(http.count(Self.libraryPost) == 1)

    let held = HeldCommand()
    let second = store(HeldRoute(route: Self.memoryPost, held: held, rest: http))
    let save = Task { await second.saveMemory(Self.reply, title: "Stay A", body: "x") }
    await held.waitForRequest()
    second.invalidate()
    await held.release(ScriptedCommands.error(503, "unavailable"))
    #expect(await save.value == .dropped)
    #expect(http.count(Self.memoryRead) == 0)
  }

  @Test func titlesNamesAndLinksMatchTheWeb() throws {
    #expect(ReplyText.memoryTitle("\n## **Six** `stays`\nMore") == "Six stays")
    #expect(ReplyText.memoryTitle("1. First point") == "First point")
    #expect(ReplyText.memoryTitle(String(repeating: "word ", count: 30)) == String(repeating: "word ", count: 15) + "word…")
    #expect(ReplyText.libraryFileName("# Stays: A/B?") == "Stays A B.md")
    #expect(ReplyText.libraryFileName("OK") == "reply.md")
    #expect(ReplyText.prefix("ab😀", 3) == "ab")
    let address = try BotroomAddress.parse("https://botroom.example")
    #expect(MessageLink.url(address, botId: "bot 1", chatId: "10779.0", receivedId: 7) == "https://botroom.example/b/bot%201/c/10779.0?card=received-7")
    #expect(MessageLink.url(address, botId: "b/1", chatId: "c", receivedId: nil) == "https://botroom.example/b/b%2F1/c/c")
    #expect(MessageLink.receivedId(of: Self.reply, in: [.init(id: 9, messageKey: "[41,0]"), .init(id: 10, messageKey: "[41,1]")]) == 9)
  }
}

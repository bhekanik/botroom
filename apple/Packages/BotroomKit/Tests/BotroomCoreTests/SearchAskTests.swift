import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct SearchAskTests {
  private let bots = [RosterBot(id: "pa", name: "PA"), RosterBot(id: "pal", name: "PA Lite"), RosterBot(id: "chef", name: "Chef")]

  @Test func theLongestNameWinsAndTheRestIsTheMessage() {
    #expect(SearchAsk("hello", bots: bots) == nil)
    #expect(SearchAsk("@", bots: bots) == .picking(prefix: ""))
    #expect(SearchAsk(" @ch", bots: bots) == .picking(prefix: "ch"))
    #expect(SearchAsk("@pa lite  what now? ", bots: bots) == .bot(bots[1], message: "what now?"))
    #expect(SearchAsk("@PA book it", bots: bots) == .bot(bots[0], message: "book it"))
    #expect(SearchAsk("@PA", bots: bots) == .bot(bots[0], message: ""))
    #expect(SearchAsk("@pacific", bots: bots) == .picking(prefix: "pacific"))
  }

  @Test func theDirectoryNamesFormerNamesAndWhoCanBeAsked() throws {
    let directory = try #require(SearchDirectory.decode(Data(#"{"data":{"people":[{"key":"u1","name":"Alex","you":true}],"bots":[{"id":"pa","formerNames":["Butler"],"access":{"limited":false,"groupOnly":false}},{"id":"seen","access":{"limited":false,"groupOnly":true}},{"id":"kept","access":{"limited":true,"groupOnly":false}},{"id":"ended","access":{"limited":true,"groupOnly":false}},{"id":"plain"}],"chats":[{"id":"c1","botId":"kept","access":{"canSend":true}},{"id":"c2","botId":"ended","access":{"canSend":false}},{"id":"c3","botId":"seen","groupId":"g"}]}}"#.utf8)))
    #expect(directory.formerNames == ["pa": ["Butler"]] && directory.askable == ["pa", "kept", "plain"] && directory.people.map(\.label) == ["You"])
  }

  @Test func anAskIsOneSendThatIsNeverRepeatedAndLeavesTheDraftAlone() async throws {
    let fixture = ComposerFixture()
    let http = fixture.http, composer = fixture.make()
    composer.draft = "half a thought"
    http.onRequest = { route in
      guard route == "POST messages" else { return }
      let body = http.bodies("POST messages").last.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      http.replies["GET operation"] = [ScriptedCommands.receipt(body?["operationId"] as? String ?? "")]
    }
    let task = try #require(composer.ask("  Book the table ", working: false))
    #expect(composer.ask("Book the table", working: false) == nil)
    await task.value
    #expect(composer.composerSendCount == 0 && composer.sendCount == 1)
    #expect(http.count("POST messages") == 1 && http.count("GET operation") == 1)
    let data = try #require(http.bodies("POST messages").first)
    let sent = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    #expect(sent["text"] as? String == "Book the table" && composer.draft == "half a thought" && composer.notice == nil)
  }

  @Test func anAskThatCannotBeConfirmedKeepsItsWordsAndBlocksAnother() async {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    await composer.ask("Book the table", working: false)?.value
    #expect(fixture.http.count("POST messages") == 1 && composer.recoverable.map(\.text) == ["Book the table"])
    #expect(composer.ask("Book the table", working: false) == nil && fixture.http.count("POST messages") == 1)
  }

  @Test func memoryAndLibraryResultsOpenTheirTabs() throws {
    func result(_ kind: String, chat: String? = nil) -> SearchResult {
      SearchResult(kind: SearchKind(kind), botId: "pa", botName: "PA", chatId: chat, date: nil, snippet: "", citation: kind, anchor: nil)
    }
    let address = CardFixtures.address
    for (kind, panel) in [("artifact", "library"), ("knowledge", "memory"), ("constraint", "memory"), ("proposal", "memory")] {
      #expect(result(kind, chat: "old").target(address: address, bots: ["pa"], chatIds: ["pa": "c1"]) == .panel(botId: "pa", panel))
    }
    #expect(!result("artifact").opensHere(bots: [], chatIds: [:]))
  }
}

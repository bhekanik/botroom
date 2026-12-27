import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct BotProfileStoreTests {
  private let address = try! BotroomAddress.parse("room.example.com")
  private let mini = ModelRef(provider: "openai", model: "gpt-5.5-mini")
  private let green = FaceRecord(body: "blob", color: "green", eyes: "pill", eyeScale: 1)
  private final class Desk { var chatId: String?; var opened = 0; var empty: Bool?; var changed = 0; var ended = false; var current = true; init(_ chatId: String? = "chat-1") { self.chatId = chatId } }

  private func store(_ server: NerdServer, desk: Desk = Desk()) -> BotProfileStore {
    let links = BotProfileLinks()
    links.chatId = { _ in desk.chatId }
    links.openChat = { _ in desk.opened += 1; desk.chatId = "chat-9"; return desk.chatId }
    links.changed = { desk.changed += 1 }
    links.transcriptIsEmpty = { _ in desk.empty }
    return BotProfileStore(botId: "b", address: address, cookie: "fixture", http: server, links: links,
                           isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  @Test func overviewCountsRequireTheSelectedChatAndDistinguishMissingFromEmpty() throws {
    let original = ProfileFixture().reply.body
    let missing = try #require(BotProfileSnapshot.decode(original, botId: "b", readChat: true))
    #expect(missing.workCount == nil && missing.noteCount == nil)
    let body = Data(String(decoding: original, as: UTF8.self).replacingOccurrences(of: #""bots":"#, with: #""work":[],"knowledge":[{},{}],"bots":"#).utf8)
    let selected = try #require(BotProfileSnapshot.decode(body, botId: "b", readChat: true))
    #expect(selected.workCount == 0 && selected.noteCount == 2)
    let other = try #require(BotProfileSnapshot.decode(body, botId: "b", readChat: false))
    #expect(other.workCount == nil && other.noteCount == nil)
  }

  @Test func renameSendsTheRevisionItOpenedWithAndOffersTheOldNamesMentions() async throws {
    let server = NerdServer([ProfileFixture().reply, ProfileFixture.renamed("Garden", former: "Planner", revision: 20, mentions: ProfileFixture.mention("notes", before: "Ask Planner")),
                             ProfileFixture(name: "Garden", formerNames: ["Planner"], revisions: [(20, "name:b")]).reply,
                             ProfileFixture.ok("{}"), ProfileFixture(revisions: [(21, "name:b")]).reply])
    let profile = store(server)
    await profile.refresh()
    let opened = try #require(profile.value)
    #expect(await profile.save(.rename("Garden"), opened: opened) == .done)
    #expect(profile.bot?.name == "Garden" && profile.renamed?.formerName == "Planner" && profile.renamed?.editable == 1)
    #expect(profile.notice == ProfileNotice(words: "Renamed to Garden", canUndo: true))
    #expect(try await server.posted(1).matches(["name": "Garden", "expectedRevision": 9]))
    #expect(await server.requests[0].url?.query == "transcript=none&chat=chat-1")
    #expect(await profile.undoLast())
    #expect(profile.bot?.name == "Planner" && profile.renamed == nil && profile.notice == nil)
    #expect(try await server.posted(3).matches(["botId": "b", "id": 20, "expectedRevision": 20]))
  }

  @Test func aLostRenameReplyIsReadBackWithItsMentionsAndNeverSentTwice() async throws {
    let server = NerdServer([ProfileFixture().reply, ScriptedTranscripts.missing, ProfileFixture(name: "Garden", formerNames: ["Planner"]).reply,
                             ProfileFixture.ok(#"{"mentions":[\#(ProfileFixture.mention("notes", before: "Ask Planner"))]}"#)])
    let profile = store(server)
    await profile.refresh()
    #expect(await profile.save(.rename("Garden"), opened: try #require(profile.value)) == .done)
    #expect(profile.notice == ProfileNotice(words: "Renamed to Garden", canUndo: false) && profile.problem == nil)
    #expect(profile.renamed?.editable == 1)
    #expect(await server.posts == ["/api/v1/bots/b/rename"])
    #expect(await server.requests[3].url?.absoluteString.hasSuffix("/api/v1/bots/b/mentions?name=Planner") == true)
  }

  @Test func aStaleRevisionKeepsTheServersValueAndReason() async throws {
    let server = NerdServer([ProfileFixture().reply, ProfileFixture(instructions: "Changed on the web.", revisions: [(30, "responsibility:b")]).reply,
                             ProfileFixture.error(400, BotProfileStore.stale), ProfileFixture(instructions: "Changed on the web.", revisions: [(30, "responsibility:b")]).reply])
    let profile = store(server)
    await profile.refresh()
    let opened = try #require(profile.value)
    await profile.refresh()
    #expect(await profile.save(.instructions("Mine."), opened: opened) == .refused(BotProfileStore.stale))
    #expect(profile.problem(for: .instructions) == BotProfileStore.stale && profile.bot?.instructions == "Changed on the web.")
    #expect(try await server.posted(2)["expectedRevision"] as? Int == 7)
    #expect(await server.posts.count == 1)
  }

  @Test func aBotWithNoConversationOpensItBeforeItReadsTheRevision() async throws {
    let server = NerdServer([ProfileFixture(revisions: []).reply, ProfileFixture().reply, ProfileFixture.ok(#"{"setting":"model:b","before":null,"after":null,"revision":40,"auditId":40}"#),
                             ProfileFixture(model: "gpt-5.5-mini").reply])
    let desk = Desk(nil)
    let profile = store(server, desk: desk)
    await profile.refresh()
    #expect(profile.value?.revision(of: .model) == nil)
    #expect(await profile.save(.model(mini), opened: try #require(profile.value)) == .done)
    #expect(desk.opened == 1)
    let body = try await server.posted(2)
    #expect(body["expectedRevision"] as? Int == 3 && body["chatId"] as? String == "chat-9" && body["setting"] as? String == "model")
  }

  @Test func aBotWithNoConversationRefusesWhenTheValueMovedSinceItWasOpened() async throws {
    let server = NerdServer([ProfileFixture(revisions: []).reply, ProfileFixture(instructions: "Changed on the web.").reply])
    let profile = store(server, desk: Desk(nil))
    await profile.refresh()
    #expect(await profile.save(.instructions("Mine."), opened: try #require(profile.value)) == .refused(BotProfileStore.stale))
    #expect(await server.posts.isEmpty)
  }

  @Test func aFaceSendsNoRevisionAndTheSeededFaceSendsNull() async throws {
    let seeded = ProfileFixture(faceCustom: false).reply
    let saved = ProfileFixture(face: #"{"v":1,"body":"blob","color":"green","eyes":"pill","eyeScale":1}"#).reply
    let server = NerdServer([seeded, ScriptedTranscripts.missing, saved, ProfileFixture.ok(#"{"face":{"v":1,"body":"blob","color":"teal","eyes":"pill","eyeScale":1},"faceCustom":false,"auditId":50,"revision":50}"#), seeded])
    let profile = store(server)
    await profile.refresh()
    #expect(await profile.save(.face(green), opened: try #require(profile.value)) == .done)
    #expect(profile.bot?.face == green)
    #expect(await profile.save(.face(nil), opened: try #require(profile.value)) == .done)
    #expect(try await server.posted(3)["face"] is NSNull)
    #expect(try await server.posted(1).fields.keys.sorted() == ["face"])
    #expect(await server.posts == ["/api/v1/bots/b/face", "/api/v1/bots/b/face"])
  }

  @Test func onlyTheOwnerCanEditAndTheServersRefusalIsShown() async throws {
    let server = NerdServer([ProfileFixture(mine: false).reply, ProfileFixture.error(403, "Only this bot’s owner can change it."), ProfileFixture(mine: false).reply])
    let profile = store(server)
    await profile.refresh()
    #expect(profile.value?.mine == false && profile.value?.canEditFace == false && profile.bot?.access?.owner == "Sam")
    #expect(await profile.save(.face(green), opened: try #require(profile.value)) == .refused("Only this bot’s owner can change it."))
    #expect(profile.notice == nil && profile.bot?.face?.color == "teal")
  }

  @Test func aSignOutDuringASaveEndsItAndALateReplyCannotTouchAnotherSignIn() async throws {
    let ended = NerdServer([ProfileFixture().reply, ProfileFixture.unauthorized])
    let desk = Desk()
    let profile = store(ended, desk: desk)
    await profile.refresh()
    #expect(await profile.save(.face(green), opened: try #require(profile.value)) == .dropped)
    #expect(desk.ended && profile.notice == nil)

    let server = NerdServer([ProfileFixture().reply, ProfileFixture.unauthorized], holdAt: 2)
    let next = Desk()
    let late = store(server, desk: next)
    await late.refresh()
    let opened = try #require(late.value)
    let save = Task { await late.save(.rename("Garden"), opened: opened) }
    await server.waitForHold()
    late.suspend(); next.current = false
    await server.release()
    #expect(await save.value == .dropped)
    #expect(!next.ended && late.pending == nil && late.notice == nil && !late.canChange)
  }

  @Test func sharingStopsAtTheFirstRefusalAndLeavesTheRestUnsent() async throws {
    let server = NerdServer([ProfileFixture().reply, ProfileFixture.ok(#"{"subject":"bot","id":"b","person":"sam","shared":true,"changed":true}"#), ProfileFixture(sharedWith: ["sam"]).reply,
                             ProfileFixture.error(403, "No."), ProfileFixture(sharedWith: ["sam"]).reply])
    let profile = store(server)
    await profile.refresh()
    let people = try #require(profile.value).otherPeople
    #expect(people.map(\.name) == ["Sam", "Kit"])
    #expect(await profile.share([(people[0], true), (people[1], true)]) == .refused("No."))
    #expect(profile.bot?.access?.sharedWith.map(\.id) == ["sam"] && profile.problem(for: .sharing) == "No.")
    let body = try await server.posted(1)
    #expect(body["person"] as? String == "sam" && UUID(uuidString: body["operationId"] as? String ?? "") != nil)
  }

  @Test func aLostDeleteReplyReadsTheBotGone() async throws {
    let server = NerdServer([ProfileFixture().reply, ScriptedTranscripts.missing, ProfileFixture.error(404, "Chat not found."), ProfileFixture(gone: true).reply])
    let profile = store(server)
    await profile.refresh()
    #expect(await profile.delete(confirming: "Planner") == .done)
    #expect(profile.value != nil && profile.bot == nil)
    #expect(await server.posts == ["/api/v1/bots/b/delete"])
    #expect(try await server.posted(1).matches(["confirmName": "Planner"]))
  }

  @Test func aDeleteThatIsStillStoppingSaysSoAndKeepsTheBot() async {
    let server = NerdServer([ProfileFixture().reply, ProfileFixture.error(503, "Its work is still stopping. Nothing was deleted. Try again in a moment."), ProfileFixture().reply])
    let profile = store(server)
    await profile.refresh()
    #expect(await profile.delete(confirming: "Planner") == .refused("Its work is still stopping. Nothing was deleted. Try again in a moment."))
    #expect(profile.bot?.name == "Planner" && !profile.deleting && profile.canChange)
  }

  @Test(arguments: [true, false])
  func aLostClearReplyIsCheckedAgainstTheConversation(empty: Bool) async throws {
    let server = NerdServer([ProfileFixture().reply, ScriptedTranscripts.missing])
    let desk = Desk()
    desk.empty = empty
    let profile = store(server, desk: desk)
    await profile.refresh()
    let outcome = await profile.clearConversation(operationId: "11111111-1111-4111-8111-111111111111")
    #expect(outcome == (empty ? .done : .refused("Something went wrong on the Botroom server. Try again.")))
    #expect(await server.posts == ["/api/v1/bots/b/conversation/clear"])
    #expect(try await server.posted(1)["operationId"] as? String == "11111111-1111-4111-8111-111111111111")
  }

  @Test func lostMentionsAreCheckedAgainstTheList() async throws {
    let mention = ProfileFixture.mention("notes", before: "Ask Planner")
    let server = NerdServer([ProfileFixture().reply, ProfileFixture.renamed("Garden", former: "Planner", revision: 20, mentions: mention), ProfileFixture(name: "Garden", formerNames: ["Planner"]).reply,
                             ScriptedTranscripts.missing, ProfileFixture.ok(#"{"mentions":[\#(mention)]}"#),
                             ScriptedTranscripts.missing, ProfileFixture.ok(#"{"mentions":[]}"#)])
    let profile = store(server)
    await profile.refresh()
    await profile.save(.rename("Garden"), opened: try #require(profile.value))
    let chosen = try #require(profile.renamed).mentions
    #expect(await profile.applyMentions(chosen) == .refused("Something went wrong on the Botroom server. Try again."))
    #expect(profile.problem(for: .mentions) == "Something went wrong on the Botroom server. Try again." && profile.renamed?.editable == 1)
    #expect(await profile.applyMentions(chosen) == .done)
    #expect(profile.renamed == nil && profile.notice == ProfileNotice(words: "Updated 1 mention", canUndo: false))
    #expect(await server.posts.filter { $0.hasSuffix("/apply") }.count == 2)
  }

  @Test func anOldNameIsMarkedOnlyAsAWholeWord() {
    #expect(BotMention.marks("Ask planner, not Planners.", name: "Planner").map { $0.marked ? "[\($0.text)]" : $0.text }.joined() == "Ask [planner], not Planners.")
    #expect(BotMention.marks("C++ bot (C++)", name: "C++").filter(\.marked).count == 2)
  }

  @Test func theDownloadedCopyKeepsItsNameAndNeverAPath() {
    #expect(BotCopyClient.name("attachment; filename=\"a.md\"; filename*=UTF-8''Garden%20bot.md") == "Garden bot.md")
    #expect(BotCopyClient.name("attachment; filename*=UTF-8''..%2F..%2Fx.md") == "x.md")
  }
}

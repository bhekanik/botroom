import Foundation
import Testing
@testable import BotroomCore

enum MemoryFixture {
  static func note(_ id: String = "n1", revision: Int = 3, title: String = "Boiler", body: String = "Serviced in May.", editable: Bool = true, scope: String = "private") -> String {
    #"{"id":"\#(id)","revision":\#(revision),"title":"\#(title)","body":"\#(body)","type":"fact","tags":["home/heating"],"links":[],"claim":"observation","eventTime":null,"validFrom":null,"validUntil":null,"confidence":0.8,"sensitivity":"ordinary","scope":"\#(scope)","observed":"2026-11-30","editable":\#(editable),"sources":[{"chatId":"chat-1","entryId":4,"timestamp":null}],"citation":"knowledge:\#(id)@\#(revision)"}"#
  }
  static func workspace(_ notes: [String] = [note()], cards: String = "", compactions: String = "") -> HTTPResult {
    ProfileFixture.ok(#"{"knowledge":[\#(notes.joined(separator: ","))],"policyCards":[\#(cards)],"compactions":[\#(compactions)],"context":{"technical":{"contextWindow":200000,"lastInputTokens":1200,"warnAt":1,"compactAt":150848}},"settings":{"timezone":"Europe/London"}}"#)
  }
  static func notes(_ notes: [String]) -> HTTPResult { ProfileFixture.ok(#"{"notes":[\#(notes.joined(separator: ","))]}"#) }
  static let gone = ProfileFixture.error(400, "Knowledge not found in this bot scope.")
  static let retired = ProfileFixture.ok(#"{"id":"n1","revision":4,"status":"forgotten"}"#)
}

@MainActor @Suite struct MemoryStoreTests {
  private let address = try! BotroomAddress.parse("room.example.com")
  private final class Desk { var chatId: String? = "chat-1"; var current = true; var ended = false }

  private func store(_ server: NerdServer, desk: Desk = Desk()) -> BotMemoryStore {
    BotMemoryStore(botId: "b", address: address, cookie: "fixture", http: server, chatId: { _ in desk.chatId }, isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  private func draft(_ title: String = "Boiler", _ body: String = "Serviced in June.") -> MemoryDraft {
    var draft = MemoryDraft()
    draft.title = title; draft.body = body; draft.tags = "home/heating"
    return draft
  }

  @Test func aNoteIsAddedAndAnEditCarriesItsRevisionAndTheFieldsItDoesNotShow() async throws {
    let server = NerdServer([MemoryFixture.workspace(), ProfileFixture.ok(MemoryFixture.note("n2", revision: 1, title: "Car")), MemoryFixture.workspace(),
                             ProfileFixture.ok(MemoryFixture.note(revision: 4, body: "Serviced in June.")), MemoryFixture.workspace()])
    let memory = store(server)
    await memory.refresh()
    #expect(await memory.save(draft("Car"), editing: nil, openedIn: "chat-1") == .done)
    let added = try await server.posted(1)
    #expect(added["expectedRevision"] == nil && added["id"] == nil)
    let note = try #require(memory.value?.notes.first)
    var edit = MemoryDraft(note)
    edit.body = "Serviced in June."
    #expect(await memory.save(edit, editing: note, openedIn: "chat-1") == .done)
    let sent = try await server.posted(3)
    #expect(sent["id"] as? String == "n1" && sent["expectedRevision"] as? Int == 3)
    let fields = try #require(sent["note"] as? [String: any Sendable])
    #expect(fields["confidence"] as? Double == 0.8 && fields["claim"] as? String == "observation" && fields["body"] as? String == "Serviced in June.")
    #expect(Set(fields.keys) == ["title", "body", "type", "tags", "claim", "links", "eventTime", "validFrom", "validUntil", "confidence", "sensitivity"])
  }

  @Test func aLostAddIsReadBackAndNeverSentTwice() async throws {
    let server = NerdServer([MemoryFixture.workspace(), ScriptedTranscripts.missing, MemoryFixture.notes([MemoryFixture.note("n2", revision: 1, title: "Car", body: "Serviced in June.")]),
                             MemoryFixture.workspace()])
    let memory = store(server)
    await memory.refresh()
    #expect(await memory.save(draft("Car"), editing: nil, openedIn: "chat-1") == .done)
    #expect(await server.posts == ["/api/v1/chats/chat-1/knowledge/notes"])
  }

  @Test func aLostAddThatDidNotLandSaysSoAndReadsBeforeTheNextSend() async throws {
    let server = NerdServer([MemoryFixture.workspace(), ScriptedTranscripts.missing, MemoryFixture.notes([]), MemoryFixture.workspace()])
    let memory = store(server)
    await memory.refresh()
    #expect(await memory.save(draft("Car"), editing: nil, openedIn: "chat-1") == .refused("Something went wrong on the Botroom server. Try again."))
    #expect(await server.posts.count == 1 && memory.canChange)
  }

  @Test func aLostAddThatCannotBeReadBackHoldsTheNextChangeUntilARead() async throws {
    let server = NerdServer([MemoryFixture.workspace(), ScriptedTranscripts.missing, ScriptedTranscripts.missing, ScriptedTranscripts.missing,
                             MemoryFixture.workspace([MemoryFixture.note("n2", title: "Car", body: "Serviced in June.")]), ProfileFixture.error(400, "Existing knowledge n2; read and extend with its revision.") ,
                             MemoryFixture.workspace()])
    let memory = store(server)
    await memory.refresh()
    #expect(await memory.save(draft("Car"), editing: nil, openedIn: "chat-1") == .refused(BotMemoryStore.unconfirmedNote))
    #expect(!memory.canChange)
    #expect(await memory.save(draft("Car"), editing: nil, openedIn: "chat-1") == .refused("Existing knowledge n2; read and extend with its revision."))
    #expect(await server.requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET", "GET", "GET", "POST", "GET"])
  }

  @Test func aStaleRevisionIsRefusedWithTheServersWords() async throws {
    let newer = MemoryFixture.workspace([MemoryFixture.note(revision: 5, body: "Changed on the web.")])
    let server = NerdServer([MemoryFixture.workspace(), newer, ProfileFixture.error(400, "Knowledge revision changed or is no longer active."), newer])
    let memory = store(server)
    await memory.refresh()
    let opened = try #require(memory.value?.notes.first)
    await memory.refresh()
    #expect(await memory.save(MemoryDraft(opened), editing: opened, openedIn: "chat-1") == .refused("Knowledge revision changed or is no longer active."))
    #expect(try await server.posted(2)["expectedRevision"] as? Int == 3 && memory.value?.notes.first?.body == "Changed on the web.")
  }

  @Test func theOwnerRuleIsTheServersAndASharedNoteOfAnotherBotIsNotEditable() async throws {
    let server = NerdServer([MemoryFixture.workspace([MemoryFixture.note(), MemoryFixture.note("n9", editable: false, scope: "shared")]),
                             ProfileFixture.error(403, "Only this bot’s owner can change it."), MemoryFixture.workspace()])
    let memory = store(server)
    await memory.refresh()
    let notes = try #require(memory.value?.notes)
    #expect(notes[0].editable && notes[0].shared == nil && !notes[1].editable && notes[1].shared == "shared")
    #expect(await memory.forget(notes[0], openedIn: "chat-1") == .refused("Only this bot’s owner can change it."))
    #expect(await server.posts.count == 1)
  }

  @Test func forgetSendsTheRevisionAndALostForgetIsConfirmedByTheMissingNote() async throws {
    let server = NerdServer([MemoryFixture.workspace(), ScriptedTranscripts.missing, MemoryFixture.gone, MemoryFixture.workspace([])])
    let memory = store(server)
    await memory.refresh()
    let note = try #require(memory.value?.notes.first)
    #expect(await memory.forget(note, openedIn: "chat-1") == .done)
    #expect(try await server.posted(1).matches(["expectedRevision": 3]))
    #expect(await server.posts == ["/api/v1/chats/chat-1/knowledge/notes/n1/forget"] && memory.value?.notes.isEmpty == true)
  }

  @Test func supersedeNamesTheReplacement() async throws {
    let server = NerdServer([MemoryFixture.workspace(), MemoryFixture.retired, MemoryFixture.workspace([])])
    let memory = store(server)
    await memory.refresh()
    #expect(await memory.forget(try #require(memory.value?.notes.first), replacement: "n2", openedIn: "chat-1") == .done)
    #expect(try await server.posted(1).matches(["expectedRevision": 3, "replacement": "n2"]))
  }

  @Test func aLostShareIsFoundAsItsReviewAndARepeatKeepsItsRequest() async throws {
    let review = #"{"status":"pending","payload":{"kind":"knowledge","id":"n1","expectedRevision":3}}"#
    let server = NerdServer([MemoryFixture.workspace(), ScriptedTranscripts.missing, MemoryFixture.workspace(), MemoryFixture.workspace(),
                             ScriptedTranscripts.missing, MemoryFixture.workspace(cards: review), MemoryFixture.workspace()])
    let memory = store(server)
    await memory.refresh()
    let note = try #require(memory.value?.notes.first)
    #expect(await memory.share(note, openedIn: "chat-1") != .done && memory.problem != nil)
    #expect(await memory.share(note, openedIn: "chat-1") == .done)
    #expect(memory.notice == "Sharing review is in this chat. Nothing is shared until you approve it.")
    #expect(try await server.posted(1)["requestId"] as? String == server.posted(4)["requestId"] as? String)
  }

  @Test func aLostRestoreIsCheckedAgainstTheExport() async throws {
    let bundle = #"{"version":1,"notes":["a","b"]}"#
    let server = NerdServer([MemoryFixture.workspace(), ScriptedTranscripts.missing, ProfileFixture.ok(#"{"version":1,"notes":["b","a","c"]}"#), MemoryFixture.workspace()])
    let memory = store(server)
    await memory.refresh()
    #expect(await memory.restore("not json", openedIn: "chat-1") == .refused("That isn’t valid export JSON."))
    #expect(await memory.restore(bundle, openedIn: "chat-1") == .done)
    #expect(await server.posts == ["/api/v1/chats/chat-1/knowledge/restore"])
  }

  @Test func theExportIsTheBundleARestoreTakes() async throws {
    let server = NerdServer([MemoryFixture.workspace(), ProfileFixture.ok(#"{"version":1,"notes":["---\nid: n1"]}"#)])
    let memory = store(server)
    await memory.refresh()
    let data = try #require(await memory.export(from: "chat-1"))
    #expect(try JSONDecoder().decode(MemoryExport.Bundle.self, from: data).notes == ["---\nid: n1"])
  }

  @Test func aSearchKeepsTheLatestWordsAndARefusedSearchSaysWhy() async throws {
    let server = NerdServer([MemoryFixture.workspace(), MemoryFixture.notes([MemoryFixture.note("n7")]), ProfileFixture.error(400, "Invalid knowledge query.")])
    let memory = store(server)
    await memory.refresh()
    await memory.search(" a+b ")
    guard case .notes(let found) = memory.found else { Issue.record("\(memory.found)"); return }
    #expect(found.map(\.id) == ["n7"] && memory.query == "a+b")
    #expect(await server.requests[1].url?.query == "q=a%2Bb")
    await memory.search("other")
    #expect(memory.found == .failed("Invalid knowledge query."))
    await memory.search("")
    #expect(memory.found == .none)
  }

  @Test func signOutEndsTheSessionAndAReplyThatArrivesAfterItChangesNothing() async throws {
    let desk = Desk()
    let memory = store(NerdServer([ProfileFixture.unauthorized]), desk: desk)
    await memory.refresh()
    #expect(desk.ended && memory.value == nil)

    let held = NerdServer([MemoryFixture.workspace(), MemoryFixture.retired], holdAt: 2)
    let other = store(held)
    await other.refresh()
    let note = try #require(other.value?.notes.first)
    let forgetting = Task { await other.forget(note, openedIn: "chat-1") }
    await held.waitForHold()
    other.suspend()
    await held.release()
    #expect(await forgetting.value == .dropped)
    #expect(other.notice == nil && other.work == nil && other.value?.notes.count == 1)
  }

  @Test func aBotWithNoConversationAndAChangedConversationSendNothing() async throws {
    let desk = Desk()
    desk.chatId = nil
    let server = NerdServer([MemoryFixture.workspace()])
    let memory = store(server, desk: desk)
    await memory.refresh()
    #expect(memory.value?.chatId == nil && memory.fresh)
    desk.chatId = "chat-1"
    await memory.refresh()
    desk.chatId = "chat-2"
    #expect(await memory.save(draft(), editing: nil, openedIn: "chat-1") == .refused(BotMemoryStore.chatChanged))
    #expect(await server.posts.isEmpty)
  }

  @Test func readingNowUsesTheRecordedCompactionAndItsMeasuredFacts() throws {
    let record = #"{"id":"c0","status":"pending","reason":"x"},{"id":"c1","status":"recorded","reason":"threshold","generation":2,"coveredCount":12,"keptEntryId":"e9","summary":"Earlier <summary>\nPlans for May.\n</summary>","pinned":{"openWork":1},"audit":{"keptEntries":4,"trigger":"warm_cache","quality":"degraded","reason":"missing date","coveredAt":{"from":1794528000000,"to":1794528000000}}}"#
    let snapshot = try #require(MemorySnapshot.decode(MemoryFixture.workspace(compactions: record).body, chatId: "chat-1"))
    let reading = try #require(snapshot.reading)
    #expect(reading.summary == "Plans for May." && reading.degraded && !reading.longSummary)
    #expect(reading.kept == "The latest 4 messages, word for word. 1 open item carried with its name.")
    #expect(reading.why == "The conversation was getting long and quiet, so it was condensed while that was cheap.")
    #expect(reading.covered(in: snapshot.zone).hasPrefix("12 messages, from "))
    #expect(reading.technical(snapshot.window).contains("summary quality  degraded: missing date\ncontext window   200,000 tokens\nlast input       1,200 tokens"))
  }

  @Test func aNoteShowsItsKindItsTagsAndWhereItCameFrom() throws {
    let note = try JSONDecoder().decode(MemoryNote.self, from: Data(MemoryFixture.note().utf8))
    #expect(note.line == "Fact · Heating")
    #expect(note.provenance.hasPrefix("{\n  \"citation\": \"knowledge:n1@3\",\n  \"revision\": 3,\n  \"observed\": \"2026-11-30\",\n  \"eventTime\": null,"))
    #expect(note.provenance.contains("      \"entryId\": 4,"))
    #expect(MemoryNote.titled("two-word_kind") == "Two Word Kind")
    #expect(MemoryNote.kindLabel("fact") == "Fact")
    #expect(MemoryNote.kindLabel("concept") == "Idea")
    #expect(MemoryNote.kindLabel("project") == "Project")
    #expect(MemoryNote.kindLabel("synthesis") == "Summary")
    #expect(MemoryNote.kindLabel("custom_kind") == "Custom Kind")
  }

  @Test func restoreSetsCountSpecificNotices() async throws {
    let bundle = #"{"version":1,"notes":["a"]}"#
    let server = NerdServer([
      MemoryFixture.workspace(), ProfileFixture.ok(#"{"indexed":0}"#), MemoryFixture.workspace(),
      ProfileFixture.ok(#"{"indexed":1}"#), MemoryFixture.workspace(),
      ProfileFixture.ok(#"{"indexed":3}"#), MemoryFixture.workspace(),
      ProfileFixture.ok("{}"), MemoryFixture.workspace(),
    ])
    let memory = store(server)
    await memory.refresh()
    #expect(await memory.restore(bundle, openedIn: "chat-1") == .done)
    #expect(memory.notice == "All notes in that file are already here")
    #expect(await memory.restore(bundle, openedIn: "chat-1") == .done)
    #expect(memory.notice == "1 note restored")
    #expect(await memory.restore(bundle, openedIn: "chat-1") == .done)
    #expect(memory.notice == "3 notes restored")
    #expect(await memory.restore(bundle, openedIn: "chat-1") == .done)
    #expect(memory.notice == "Notes restored")
  }
}

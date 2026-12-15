import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct TranscriptRecordTests {
  private let renamed = RecordWorld.row(7, "name:butler", before: #"{"name":"Butler","aliases":[]}"#, after: #"{"name":"Pip","aliases":[]}"#)

  private func count(_ server: ScriptedServer, _ key: String) -> Int { server.requests(key).count }

  @Test func theLineHasTheWebsWordsInEveryState() {
    func line(_ row: [String: Any]) -> SavedAboutYou { SavedAboutYou.decode(["saved": [row]])[0] }
    let saved = line(RecordWorld.saved())
    #expect(saved.verb + saved.rest == "Remembered about you: Has two children" && saved.action == "Undo")
    let removed = line(RecordWorld.saved(removed: true))
    #expect(removed.verb + removed.rest == "Removed from About you: Has two children" && removed.action == "Restore")
    let gone = line(RecordWorld.saved(removed: true, forgotten: true))
    #expect(gone.verb + gone.rest == "Forgotten from About you: your bots can’t save it again" && gone.action == nil)
  }

  @Test func undoRemovesTheLineWithItsRevisionAndRestoreBringsItBack() async throws {
    let server = ScriptedServer(), desk = RecordDesk(), cards = desk.cards(server)
    server.on(RecordWorld.workspace, RecordWorld.page(), RecordWorld.page(saved: [RecordWorld.saved(removed: true, revision: 4)]), RecordWorld.page(saved: [RecordWorld.saved(revision: 5)]))
    server.on(RecordWorld.remove, RecordWorld.done)
    server.on(RecordWorld.restore, RecordWorld.done)
    await cards.refresh()
    let first = try #require(cards.records.record("about-you-a1"))
    #expect(cards.records.slots(calls: [], notBefore: nil).map(\.id) == ["about-you-a1"])
    await cards.records.act(on: first)
    #expect(server.json(try #require(server.requests(RecordWorld.remove).first))["expectedRevision"] as? Int == 3)
    let second = try #require(cards.records.record("about-you-a1"))
    await cards.records.act(on: second)
    #expect(server.json(try #require(server.requests(RecordWorld.restore).first))["expectedRevision"] as? Int == 4)
    #expect(cards.records.problems.isEmpty && cards.records.busy == nil)
  }

  @Test func aLostReplyIsReadBackAndNeverSentTwice() async throws {
    let server = ScriptedServer(), desk = RecordDesk(), cards = desk.cards(server)
    server.on(RecordWorld.workspace, RecordWorld.page(), RecordWorld.page(saved: [RecordWorld.saved(removed: true, revision: 4)]))
    server.on(RecordWorld.remove, .failure(.unreachable))
    await cards.refresh()
    await cards.records.act(on: try #require(cards.records.record("about-you-a1")))
    #expect(count(server, RecordWorld.remove) == 1 && cards.records.problems.isEmpty)
    guard case .aboutYou(let entry) = cards.records.record("about-you-a1") else { Issue.record("The line is gone."); return }
    #expect(entry.removed)
  }

  @Test func aLostReplyThatDidNotLandSaysSo() async throws {
    let server = ScriptedServer(), desk = RecordDesk(), cards = desk.cards(server)
    server.on(RecordWorld.workspace, RecordWorld.page())
    server.on(RecordWorld.remove, .result(HTTPResult(status: 502, headers: [:], body: Data("bad gateway".utf8))))
    await cards.refresh()
    await cards.records.act(on: try #require(cards.records.record("about-you-a1")))
    #expect(cards.records.problems["about-you-a1"] == TranscriptRecordStore.failed && count(server, RecordWorld.remove) == 1)
  }

  @Test func whenTheReadAlsoFailsNothingIsSentUntilCheckReads() async throws {
    let server = ScriptedServer(), desk = RecordDesk(), cards = desk.cards(server)
    server.on(RecordWorld.workspace, RecordWorld.page(), .failure(.unreachable), RecordWorld.page(saved: [RecordWorld.saved(removed: true, revision: 4)]))
    server.on(RecordWorld.remove, .failure(.unreachable))
    await cards.refresh()
    let record = try #require(cards.records.record("about-you-a1"))
    await cards.records.act(on: record)
    #expect(cards.records.uncertain == ["about-you-a1"] && cards.records.problems["about-you-a1"] == TranscriptRecordStore.unknown)
    await cards.records.act(on: record)
    #expect(count(server, RecordWorld.remove) == 1)
    await cards.records.checkAgain(record)
    #expect(cards.records.uncertain.isEmpty && cards.records.problems.isEmpty && count(server, RecordWorld.remove) == 1)
  }

  @Test func aStaleRevisionAndAnotherOwnersBotKeepTheServersWords() async throws {
    for words in ["This changed since you opened it. Reopen About you and try again.", "That’s already back in About you."] {
      let server = ScriptedServer(), desk = RecordDesk(), cards = desk.cards(server)
      server.on(RecordWorld.workspace, RecordWorld.page(), RecordWorld.page(saved: [RecordWorld.saved(revision: 9)]))
      server.on(RecordWorld.remove, RecordWorld.refused(words))
      await cards.refresh()
      await cards.records.act(on: try #require(cards.records.record("about-you-a1")))
      #expect(cards.records.problems["about-you-a1"] == words)
      guard case .aboutYou(let now) = cards.records.record("about-you-a1") else { Issue.record("The line is gone."); return }
      #expect(now.revision == 9)
    }
    let server = ScriptedServer(), desk = RecordDesk(), cards = desk.cards(server)
    server.on(RecordWorld.workspace, RecordWorld.page(audit: [renamed]))
    server.on(RecordWorld.undo, RecordWorld.refused("Only this bot’s owner can undo its rename.", status: 403, code: "operation_denied"))
    await cards.refresh()
    await cards.records.act(on: try #require(cards.records.record("preference-7")))
    #expect(cards.records.problems["preference-7"] == "Only this bot’s owner can undo its rename.")
  }

  @Test func aPreferenceUndoNamesItsRowAndIsConfirmedByTheUndoRow() async throws {
    let server = ScriptedServer(), desk = RecordDesk(), cards = desk.cards(server)
    let undone = RecordWorld.row(8, "name:butler", actor: "undo", before: #"{"name":"Pip","aliases":[]}"#, after: #"{"name":"Butler","aliases":[]}"#)
    server.on(RecordWorld.workspace, RecordWorld.page(audit: [renamed]), RecordWorld.page(audit: [undone, renamed]))
    server.on(RecordWorld.undo, .failure(.unreachable))
    await cards.refresh()
    let record = try #require(cards.records.record("preference-7"))
    #expect(cards.records.canAct(on: record))
    await cards.records.act(on: record)
    let body = server.json(try #require(server.requests(RecordWorld.undo).first))
    #expect(body["botId"] as? String == "butler" && body["chatId"] as? String == "c1" && body["id"] as? Int == 7 && body["expectedRevision"] as? Int == 7)
    #expect(cards.records.problems.isEmpty && count(server, RecordWorld.undo) == 1)
    #expect(!cards.records.canAct(on: record))
  }

  @Test func nothingIsSentWhileTheConnectionIsHeldOrAfterSignOut() async throws {
    let server = ScriptedServer(), desk = RecordDesk(), cards = desk.cards(server)
    server.on(RecordWorld.workspace, RecordWorld.page())
    server.on(RecordWorld.remove, RecordWorld.refused("Sign in again.", status: 401, code: "auth_required"))
    await cards.refresh()
    let record = try #require(cards.records.record("about-you-a1"))
    desk.held = true
    await cards.records.act(on: record)
    #expect(count(server, RecordWorld.remove) == 0)
    desk.held = false
    await cards.records.act(on: record)
    #expect(desk.ended && count(server, RecordWorld.remove) == 1)
    desk.current = false
    await cards.records.act(on: record)
    #expect(count(server, RecordWorld.remove) == 1)
  }
}

@Suite struct PreferenceAuditTests {
  private let start = Date(timeIntervalSince1970: RecordWorld.created / 1000)
  private var during: [PreferenceCall] { [PreferenceCall(id: "c", from: start.addingTimeInterval(-5), to: start.addingTimeInterval(5))] }
  private let london = TimeZone(identifier: "Europe/London")!
  private let locale = Locale(identifier: "en_GB")

  @Test func onlyAChangeThisConversationsBotMadeHereIsShown() {
    let audit = RecordWorld.audit([
      RecordWorld.row(9, "name:butler", actor: "undo", after: "\"x\""), RecordWorld.row(8, "chat_model:c1", actor: "human", after: #"{"provider":"openai","model":"gpt-5.5"}"#),
      RecordWorld.row(7, "chat_model:other", after: "{}"), RecordWorld.row(6, "name:butler", after: "\"y\""), RecordWorld.row(5, "timezone", after: "\"UTC\""),
      RecordWorld.row(4, "responsibility:butler", actor: "human", after: "\"z\""), RecordWorld.row(3, "model:butler", before: "{\"a\":1}", after: "{ \"a\": 1 }"),
    ])
    #expect(audit.shown(chatId: "c1", calls: during).map(\.id) == [9, 8, 6])
    #expect(audit.shown(chatId: "c1", calls: []).map(\.id) == [8])
    #expect(audit.isSuperseded(audit.rows[3]) && !audit.isSuperseded(audit.rows[0]))
  }

  @Test func theWordsAreTheWebs() {
    func words(_ row: [String: Any]) -> String {
      let audit = RecordWorld.audit([row])
      return audit.words(audit.rows[0], bot: "ButlerBot", zone: london, locale: locale)
    }
    let time = DecisionCard.shortTime(start, zone: london, locale: locale)
    #expect(words(RecordWorld.row(1, "name:b", before: #"{"name":"Butler","aliases":[]}"#, after: #"{"name":"Pip","aliases":[{"name":"Butler"}]}"#)) == "Renamed Butler → Pip · \(time) · by ButlerBot at your request")
    #expect(words(RecordWorld.row(1, "name:b", before: #"{"name":"Pip","aliases":[{"name":"Butler"}]}"#, after: #"{"name":"Pip","aliases":[]}"#)).hasPrefix("Released old name Butler"))
    #expect(words(RecordWorld.row(1, "responsibility:b", before: "\"Plan\"", after: "\"Cook\"")) == "Instructions changed: Plan → Cook · \(time) · by ButlerBot")
    #expect(words(RecordWorld.row(1, "model:b", before: "null", after: #"{"provider":"openai","model":"gpt-5.5"}"#)) == "Default model changed: not set → GPT-5.5 · \(time) · by ButlerBot at your request")
    #expect(words(RecordWorld.row(1, "face:b", actor: "undo", before: #"{"v":1}"#, after: "null")) == "Went back to the default face · \(time) · undone")
    let daily = #"{"prompt":"Plan the day","spec":{"type":"daily","time":"08:00","timezone":"Europe/London"},"enabled":true}"#
    let later = daily.replacingOccurrences(of: "08:00", with: "09:00")
    #expect(words(RecordWorld.row(1, "schedule:s", before: daily, after: later)).hasPrefix("Changed “Plan the day”: Daily at 08:00 → Daily at 09:00"))
    #expect(words(RecordWorld.row(1, "schedule:s", before: daily, after: "null")).hasPrefix("Deleted “Plan the day”"))
    #expect(words(RecordWorld.row(1, "schedule:s", before: daily, after: daily.replacingOccurrences(of: "true", with: "false"))).hasPrefix("Paused “Plan the day”"))
    #expect(words(RecordWorld.row(1, "odd_one", actor: "system", before: "", after: "{}")) == "Odd one changed: not set → changed · \(time) · by system")
  }

  @Test func aCallAndItsAnswerJoinAcrossPages() throws {
    func page(_ entries: String) throws -> TranscriptPage {
      try #require(TranscriptPage.decode(Data(#"{"data":{"entries":[\#(entries)],"window":{"start":0,"total":2,"hasEarlier":false,"hasLater":false}},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8)))
    }
    let call = try page(#"{"id":1,"model":[{"role":"assistant","timestamp":1000,"content":[{"type":"toolCall","id":"c1","name":"set_model"},{"type":"toolCall","id":"c2","name":"mail_search"}]}]}"#)
    let answer = try page(#"{"id":2,"model":[{"role":"toolResult","toolCallId":"c1","timestamp":3000,"content":[]}]}"#)
    #expect(call.messages.isEmpty && answer.messages.isEmpty)
    let joined = PreferenceCall.joined(call.preferenceCalls ?? [], answer.preferenceCalls ?? [])
    #expect(joined == [PreferenceCall(id: "c1", from: Date(timeIntervalSince1970: 1), to: Date(timeIntervalSince1970: 3))])
    #expect(joined.first?.span?.contains(Date(timeIntervalSince1970: 2)) == true)
  }
}

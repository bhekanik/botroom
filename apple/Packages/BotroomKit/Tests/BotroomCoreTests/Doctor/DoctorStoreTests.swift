import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct DoctorStoreTests {
  private let path = "/api/v1/doctor"

  private func item(_ id: String, _ status: String = "gave_up", reason: String? = nil, extra: String = #""judgement":null"#, chat: String = #"{"id":"c1","botId":"pa","title":"PA"}"#) -> String {
    #"{"id":"\#(id)","status":"\#(status)","kind":"rate_limit","failure":"Rate limited","reason":\#(reason.map { "\"\($0)\"" } ?? "null"),"attempts":2,"maxAttempts":3,"nextAt":null,"created":1,"updated":1000,"mine":true,"private":false,"chat":\#(chat),"bot":{"id":"pa","name":"PA","face":{"v":1}},\#(extra)}"#
  }

  private func overview(_ cases: [String] = [], enabled: Bool = true, revision: Int = 4, time: String = "04:15", status: String = "on", last: String = "null", next: String = "null") -> HTTPResult {
    SettingsServer.ok(body(cases, enabled: enabled, revision: revision, time: time, status: status, last: last, next: next))
  }

  private func body(_ cases: [String], enabled: Bool = true, revision: Int = 4, time: String = "04:15", status: String = "on", last: String = "null", next: String = "null", extra: String = "") -> String {
    #"""
    {"settings":{"enabled":\#(enabled),"revision":\#(revision)},"nightly":{"time":"\#(time)","timezone":"Europe/London","status":"\#(status)","revision":7,"last":\#(last)},"retention":{"closedCaseDays":30},
     "heartbeat":{"lastCheckAt":null,"nextDueAt":null},"summary":{"days":7,"healed":1,"waiting":2,"gave_up":3,"not_retried":4},"cases":[\#(cases.joined(separator: ","))],"next":\#(next),
     "audit":[{"id":1,"caseId":null,"at":1000,"type":"switch","enabled":false}]\#(extra)}
    """#
  }

  private func make(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = [], signedOut: @escaping @MainActor () -> Void = {}) -> (DoctorStore, SettingsServer) {
    let server = SettingsServer(page: path, pages: pages, posts: posts)
    return (DoctorStore(ServiceFixtures.account(server, signedOut: signedOut)), server)
  }

  @Test func casesUseTheWebsWords() async throws {
    let judged = #""judgement":{"decision":"unfinished","reason":"Owed","withheld":false}"#, hidden = #""judgement":{"decision":"done","reason":null,"withheld":true}"#
    let (store, _) = make([overview([item("a"), item("b", "superseded", reason: "later_handoff"), item("c", "not_retried", extra: judged), item("d", "superseded", extra: hidden, chat: "null"), item("e", "new_state")])])
    await store.page(.all).refresh()
    let cases = store.cases(.all), now = Date(timeIntervalSince1970: 121)
    #expect(cases.map(\.statusWords) == ["Gave up", "Closed", "Not retried", "Set aside", "Paused"])
    #expect(cases.map(\.line) == ["PA · Rate limited", "Closed: a later hand-off to PA succeeded", "Dream: still owed: Owed", "Dream: already done (reason hidden, private chat)", "PA · Rate limited"])
    #expect(cases[0].detail(zone: nil, now: now) == "2 of 3 tries · 2 min ago" && cases[1].detail(zone: nil, now: now) == "2 min ago" && cases[3].title == "Private chat" && cases[0].title == "PA")
    let value = try #require(store.page(.all).value)
    #expect(value.counts.map(\.value) == [1, 2, 3, 4] && value.audit[0].words == "You turned the doctor off" && value.keeps == "Keeps 30 days of closed cases")
    #expect(value.heartbeatLine(zone: nil, now: now) == "Not checked yet · Nothing to do")
  }

  @Test func eventsUseTheWebsWords() throws {
    let wire = SettingsServer.ok(#"""
    {"case":\#(item("a")),"events":[{"id":1,"at":0,"type":"found","failure":"Rate limited","by":"nightly"},{"id":2,"at":0,"type":"scheduled","attempt":1,"due":60000},{"id":3,"at":0,"type":"gave_up","reason":"limit","failure":"Out of credit"},
      {"id":4,"at":0,"type":"judged","decision":"rerun","said":null,"saidWithheld":true},{"id":5,"at":0,"type":"superseded","reason":"gone"},{"id":6,"at":0,"type":"brand_new"},{"id":7,"at":0,"type":"gave_up","reason":"exhausted"},
      {"id":8,"at":0,"type":"judged","decision":"unfinished","said":"Owed","note":"not_saved","why":"memory_full"}]}
    """#)
    let detail = try #require(ServiceEnvelope<DoctorCaseDetail>.decode(wire.body))
    let words = detail.events.map { detail.words($0, zone: "UTC") }
    #expect(words[0] == "Found by the nightly checkup: Rate limited" && words[1].hasPrefix("Scheduled try 1 of 3 for ") && words[2] == "Stopped retrying: Out of credit")
    #expect(words[3] == "Dream judged this worth running again (reason hidden: another person’s private chat)" && words[4] == "Set aside: the chat is gone" && words[5] == "brand new")
    #expect(words[6] == "Gave up after 3 tries" && words[7] == "Dream judged this still owed: Owed · Kept as unfinished; the note wasn’t saved because this bot’s memory is full")
  }

  @Test func turningItOffSendsTheRevisionAndReadsALostReplyBack() async throws {
    let (store, server) = make([overview(), overview(enabled: false, revision: 5)], [.lost])
    await store.page(.all).refresh()
    #expect(await store.turn(false, filter: .all))
    #expect(try await server.body(0) == #"{"enabled":false,"expectedRevision":4}"#)
    #expect(await server.sent[0].url?.path == "/api/v1/doctor/settings")
    #expect(await server.sent.count == 1)
  }

  @Test func theNightlyTimeSendsTheRevisionItWasOpenedWith() async throws {
    let (store, server) = make([overview()], [.reply(SettingsServer.refusal("Preference changed; reload before saving.", status: 409))])
    await store.page(.all).refresh()
    let opened = try #require(store.page(.all).value?.nightly)
    #expect(await !store.setNightly("24:00", from: opened, filter: .all))
    #expect(await !store.setNightly("04:15", from: opened, filter: .all))
    #expect(await server.sent.isEmpty)
    #expect(await !store.setNightly("05:30", from: opened, filter: .all))
    #expect(try await server.body(0) == #"{"expectedRevision":7,"nightlyTime":"05:30"}"#)
    #expect(store.page(.all).error(for: DoctorStore.Key.nightly) == "Preference changed; reload before saving.")

    let (okStore, _) = make([overview(), overview(time: "05:30")], [.reply(SettingsServer.ok("{}"))])
    await okStore.page(.all).refresh()
    let fresh = try #require(okStore.page(.all).value?.nightly)
    #expect(await okStore.setNightly("05:30", from: fresh, filter: .all))
  }

  @Test func runNowSaysWhatItDid() async {
    let (store, server) = make([overview()], [.reply(SettingsServer.ok(body([], extra: #","ranNow":{"checked":1,"found":1,"retried":0}"#))), .reply(SettingsServer.ok(body([], extra: #","ranNow":{"checked":0,"found":0,"retried":0}"#))), .lost])
    await store.page(.all).refresh()
    #expect(await store.runNow(filter: .all) && store.ranNow == "Run now: checked 1 failed reply, found 1, retried 0.")
    #expect(await store.runNow(filter: .all) && store.ranNow == "Run now: no failed replies in the last three days to look at.")
    #expect(await !store.runNow(filter: .all) && store.ranNow == nil)
    #expect(store.runProblem == ServicePage<DoctorOverview>.unconfirmed && !store.running)
    #expect(await server.sent.count == 3)
  }

  @Test func aLostRunIsReadBackFromTheNightlyCheckup() async {
    let (store, server) = make([overview(), overview(last: #"{"at":5,"checked":2,"found":1,"retried":1}"#)], [.lost])
    await store.page(.all).refresh()
    #expect(await store.runNow(filter: .all) && store.ranNow == "Run now: checked 2 failed replies, found 1, retried 1.")
    #expect(await server.sent.count == 1)
  }

  @Test func morePagesFollowTheCursorAndAnEarlierPageWins() async throws {
    let (store, server) = make([overview([item("a")], next: #""30""#), overview([item("a"), item("b")], next: #""12""#), overview([item("c")])])
    await store.page(.all).refresh()
    #expect(store.hasMore(.all))
    await store.loadMore(.all)
    #expect(store.cases(.all).map(\.id) == ["a", "b"] && store.hasMore(.all))
    await store.loadMore(.all)
    let queries = await server.requests.map { $0.url?.query ?? "" }
    #expect(queries == ["", "cursor=30", "cursor=12"] && store.cases(.all).map(\.id) == ["a", "b", "c"] && !store.hasMore(.all))
  }

  @Test func eachFilterAsksForItsOwnCases() async throws {
    let (store, server) = make([overview()])
    await store.page(.gaveUp).refresh()
    #expect(await server.requests.last?.url?.query == "status=gave_up")
  }

  @Test func theBadgeCountsWhatNeedsALook() throws {
    let glance = try JSONDecoder().decode(DoctorGlance.self, from: Data(#"{"enabled":true,"revision":1,"waiting":2,"lastGaveUpAt":500}"#.utf8))
    #expect(glance.count(seen: 0) == 3 && glance.count(seen: 500) == 2)
    #expect(ServicesWorkspace.decode(SettingsServer.ok(#"{"bots":[]}"#).body)?.doctor == nil)
  }

  @Test func aMemberHasNoDoctorAndSigningOutEndsIt() async {
    let (member, _) = make([SettingsServer.refusal("Operation not found.", status: 404)])
    await member.page(.all).refresh()
    #expect(member.page(.all).value == nil && member.page(.all).pageError == "Operation not found.")
    var out = false
    let (store, server) = make([overview()], [.reply(SettingsServer.unauthorized)]) { out = true }
    await store.page(.all).refresh()
    #expect(await !store.turn(false, filter: .all) && out)
    store.suspend()
    let before = await server.requests.count
    await store.detail("a").refresh()
    await store.page(.all).refresh()
    #expect(await server.requests.count == before + 1)
  }
}

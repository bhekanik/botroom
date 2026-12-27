import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct AttentionSnapshotTests {
  @Test func theListKeepsUnreadResultsWhenTheActionableCountIsZeroAndNeverWritesReceipts() async throws {
    let http = FakeServer()
    http.replies = ["GET /api/v1/state": .init(status: 200, headers: [:], body: Self.state), "GET /api/v1/attention": .init(status: 200, headers: [:], body: attention(items: [
      ["chatId": "c", "kind": "result", "target": "received-17", "at": 100],
      ["chatId": "c", "kind": "result", "target": "received-18", "at": 200],
      ["chatId": "hidden", "kind": "input", "target": "policy-secret", "at": 300],
    ]))]
    let address = try BotroomAddress.parse("needs.example.com")
    guard case .snapshot(let snapshot) = await RosterClient(http: http).read(address, cookie: "fixture") else { Issue.record("Expected a valid state snapshot"); return }
    #expect(snapshot.attentionCount == 0)
    let rows = try #require(snapshot.attention?.items)
    #expect(rows.count == 1)
    #expect(rows.first?.anchor == "received-17")
    #expect(rows.first?.detail == "2 new replies")
    #expect(CardLink.web(address, botId: "b", chatId: "c", card: "received-17").absoluteString == "https://needs.example.com/b/b/c/c?card=received-17")
    #expect(snapshot.attention?.context == "account-context")
    #expect(Set(http.sent.compactMap { $0.url?.path }) == ["/api/v1/state", "/api/v1/attention"])
    #expect(http.sent.allSatisfy { ($0.httpMethod ?? "GET") == "GET" })
  }

  @Test func aReconnectReminderCanBeDismissedWithoutHidingAnApproval() throws {
    let snapshot = try #require(AttentionSnapshot.decode(state: Self.state, attention: attention(items: [
      ["chatId": "c", "kind": "input", "target": "reconnect-first", "at": 100],
      ["chatId": "c", "kind": "input", "target": "approval-next", "at": 200],
      ["chatId": "c", "kind": "input", "target": "policy-last", "at": 300],
    ])))
    #expect(snapshot.items.count == 2)
    #expect(snapshot.items.first(where: { $0.asks == 2 })?.anchor == "approval-next")
    #expect(snapshot.items.compactMap(\.dismissalTarget) == ["reconnect-first"])
  }

  @Test func asksOpenTheOldestCardAndIgnoreComputerDiagnostics() throws {
    let rows = try #require(AttentionSnapshot.decode(state: Self.state, attention: attention(items: [
      ["chatId": "c", "kind": "input", "target": "policy-new", "at": 500, "crossing": "Send the invitation"],
      ["chatId": "c", "kind": "input", "target": "intent-first", "at": 100],
    ], checks: [
      ["workerId": "w", "email": "person@example.com", "service": "gmail", "label": "Gmail", "code": "expired", "message": "Sign in again.", "fix": "Open Tools.", "link": "javascript:bad", "checked": 400],
      ["workerId": "w", "email": "person@example.com", "service": "calendar", "label": "Calendar", "code": "not_checked", "message": "Offline", "fix": "", "checked": NSNull()],
    ]))?.items)
    #expect(rows.count == 1)
    let ask = try #require(rows.first { $0.section == .waiting })
    #expect(ask.anchor == "intent-first")
    #expect(ask.detail == "Needs your answer · 1 more after this")
  }

  @Test func aRowNamesAGroupAndNeverTheConversation() throws {
    let rows = try #require(AttentionSnapshot.decode(state: Self.state, attention: attention(items: [
      ["chatId": "c", "kind": "failure", "target": "work-status", "at": 2],
      ["chatId": "g", "kind": "failure", "target": "work-status", "at": 1],
    ]))?.items)
    #expect(rows.map(\.detail) == ["Couldn’t finish", "Couldn’t finish · Home"] && rows.allSatisfy { $0.title == "ButlerBot" })
  }

  @Test func aGroupsAskWaitsOnYouAndOpensTheGroupAtItsMessage() throws {
    let state = try JSONSerialization.data(withJSONObject: ["data": [
      "bots": [["id": "b", "name": "ButlerBot"], ["id": "r", "name": "Researcher"]],
      "chats": [["id": "c", "botId": "b", "title": "ButlerBot"], ["id": "t", "botId": "b", "title": "Trip", "groupId": "g1"]],
    ], "meta": ["requestId": "state"]])
    let snapshot = try #require(AttentionSnapshot.decode(state: state, attention: attention(items: [
      ["chatId": "t", "kind": "escalation", "target": "escalation-1", "at": 300, "groupId": "g1", "reply": "41"],
      ["chatId": "t", "kind": "escalation", "target": "escalation-3", "at": 100, "groupId": "g1"],
    ])))
    #expect(snapshot.items.count == 1)
    let row = try #require(snapshot.items.first)
    #expect(row.dismissalTarget == "escalation-1")
    #expect(row.section == .waiting && row.groupId == "g1" && row.anchor == "41" && row.asks == 1 && row.botId == "b")
    #expect(row.detail == "ButlerBot asks you in Trip")
    #expect(snapshot.waitingBots == ["b"])
    let sections = RequestSections(snapshot, botId: "b", botName: "ButlerBot", list: nil)
    #expect(sections.sections.map(\.section) == [.waiting] && RequestSections.count(.waiting, sections.rows) == 1)
  }

  @Test func aFailedRunSaysItsReasonWhileTheBotStillShowsIt() throws {
    let state = try JSONSerialization.data(withJSONObject: ["data": [
      "bots": [["id": "b", "name": "ButlerBot", "activity": ["state": "failed", "label": "OpenRouter credits ran out", "chatId": "c", "since": 5]]],
      "chats": [["id": "c", "botId": "b", "title": "ButlerBot"], ["id": "g", "botId": "b", "title": "Home"]],
    ], "meta": ["requestId": "state"]])
    let rows = try #require(AttentionSnapshot.decode(state: state, attention: attention(items: [
      ["chatId": "c", "kind": "failure", "target": "run-1", "at": 3],
      ["chatId": "c", "kind": "failure", "target": "job-2", "at": 2],
      ["chatId": "g", "kind": "failure", "target": "run-3", "at": 1],
    ]))?.items)
    #expect(rows.map(\.detail) == ["OpenRouter credits ran out", "A computer task didn’t finish", "Couldn’t finish · Home"])
  }

  @Test func markAllAsReadReachesTheNewestUnreadResultOfAKnownChat() throws {
    let snapshot = try #require(AttentionSnapshot.decode(state: Self.state, attention: attention(items: [
      ["chatId": "c", "kind": "result", "target": "received-17", "at": 100, "eventId": 17],
      ["chatId": "c", "kind": "result", "target": "received-21", "at": 200, "eventId": 21],
      ["chatId": "hidden", "kind": "result", "target": "received-99", "at": 300, "eventId": 99],
      ["chatId": "c", "kind": "input", "target": "policy-x", "at": 400, "eventId": 500],
    ])))
    #expect(snapshot.resultsThrough == 21)
  }

  @Test func unavailableAttentionIsNotReportedAsAnEmptyList() throws {
    #expect(AttentionSnapshot.decode(state: Self.state, attention: Data()) == nil)
    #expect(AttentionSnapshot.decode(state: Self.state, attention: attention(items: []))?.items == [])
  }

  @Test func aRosterStillLoadsWhenTheListDoesNotAndTheLastListStays() async throws {
    let server = FakeServer()
    let state = HTTPResult(status: 200, headers: [:], body: Self.state)
    server.replies = ["GET /api/v1/state": state, "GET /api/v1/attention": .init(status: 200, headers: [:], body: attention(items: [["chatId": "c", "kind": "input", "target": "intent-first", "at": 100]]))]
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("needs.example.com"), account: Account(id: "a", name: "A", email: "a@example.com")),
                         cookie: "fixture", client: RosterClient(http: server), cache: RosterCache(base: directory), onSignedOut: {})
    await room.read()
    #expect(room.attention.snapshot?.items.map(\.anchor) == ["intent-first"])
    #expect(room.accountContext == "account-context")
    server.replies = ["GET /api/v1/state": state, "GET /api/v1/attention": .init(status: 503, headers: [:], body: Data())]
    await room.read()
    #expect(room.bots.map(\.id) == ["b"])
    #expect(room.attention.snapshot?.items.map(\.anchor) == ["intent-first"])
  }

  @Test func proposedRuleAttentionCarriesSummaryAndCountsMultipleWaitingItems() throws {
    let state = try JSONSerialization.data(withJSONObject: ["data": [
      "bots": [[
        "id": "b",
        "name": "ButlerBot",
        "activity": [
          "state": "needs-you",
          "label": "Needs you to decide a rule",
          "needsYou": 2,
          "chatId": "c",
          "target": "constraint-first",
          "summary": "Never edit calendar invites without asking first.",
        ],
      ]],
      "chats": [["id": "c", "botId": "b", "title": "ButlerBot"]],
    ], "meta": ["requestId": "state"]])
    let rows = try #require(AttentionSnapshot.decode(state: state, attention: attention(items: [
      ["chatId": "c", "kind": "input", "target": "constraint-first", "at": 100, "body": "Never edit calendar invites without asking first."],
      ["chatId": "c", "kind": "input", "target": "constraint-second", "at": 200, "body": "Check family quiet hours before scheduling."],
    ]))?.items)
    #expect(rows.count == 1)
    let row = try #require(rows.first)
    #expect(row.anchor == "constraint-first")
    #expect(row.asks == 2)
    #expect(row.detail == "Proposed rule: “Never edit calendar invites without asking first.” · 1 more after this")

    let decoded = try JSONDecoder().decode(BotActivity.self, from: JSONSerialization.data(withJSONObject: [
      "state": "needs-you",
      "label": "Needs you to decide a rule",
      "needsYou": 2,
      "chatId": "c",
      "target": "constraint-first",
      "summary": "Never edit calendar invites without asking first.",
    ]))
    #expect(decoded.target == "constraint-first")
    #expect(decoded.summary == "Never edit calendar invites without asking first.")
    #expect(decoded.needsYouCount == 2)
  }

  @Test func watchVoiceTurnTranscribesAudioAndRejectsBlankReplies() async throws {
    let server = FakeServer()
    let state = HTTPResult(status: 200, headers: [:], body: Self.state)
    let okTranscript = #"{"data":{"text":"  Check my schedule for tomorrow.  ","seconds":3,"provider":"whisper","cap":"ok"},"meta":{"contractVersion":"1","requestId":"t1"}}"#
    server.replies = [
      "GET /api/v1/state": state,
      "GET /api/v1/attention": .init(status: 200, headers: [:], body: attention(items: [])),
      "POST /api/v1/voice/transcribe": .init(status: 200, headers: [:], body: Data(okTranscript.utf8)),
    ]
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(
      profile: ConnectionProfile(address: try BotroomAddress.parse("watch.example.com"), account: Account(id: "a", name: "A", email: "a@example.com")),
      cookie: "fixture",
      client: RosterClient(http: server),
      cache: RosterCache(base: directory),
      onSignedOut: {}
    )
    await room.read()
    let spoken = await room.transcribeWatchVoiceTurn(botId: "b", audio: Data([0, 1, 2, 3]), durationSec: 3)
    #expect(spoken == .success("Check my schedule for tomorrow."))
    let request = try #require(server.sent.last)
    #expect(request.url?.path == "/api/v1/voice/transcribe")
    #expect(request.value(forHTTPHeaderField: "Content-Type") == "audio/mp4")

    let emptyTranscript = #"{"data":{"text":"   ","seconds":1,"provider":"whisper","cap":"ok"},"meta":{"contractVersion":"1","requestId":"t2"}}"#
    server.replies["POST /api/v1/voice/transcribe"] = .init(status: 200, headers: [:], body: Data(emptyTranscript.utf8))
    let blank = await room.transcribeWatchVoiceTurn(botId: "b", audio: Data([0, 1]), durationSec: 1)
    #expect(blank == .failure(.empty))
  }

  private static let state = try! JSONSerialization.data(withJSONObject: ["data": [
    "bots": [["id": "b", "name": "ButlerBot"]], "chats": [["id": "c", "botId": "b", "title": "ButlerBot"], ["id": "g", "botId": "b", "title": "Home"]], "attention": ["count": 0],
  ], "meta": ["requestId": "state"]])

  private func attention(items: [[String: Any]], checks: [[String: Any]] = []) -> Data {
    try! JSONSerialization.data(withJSONObject: ["data": [
      "context": "account-context", "items": items, "chats": [["chatId": "c", "botId": "b", "unread": 2, "replies": 2, "failures": 0, "pending": 0, "actionable": 0]],
      "unread": [], "received": [], "connectorChecks": checks,
    ], "meta": ["requestId": "attention"]])
  }
}

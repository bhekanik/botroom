import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct BotRequestsStoreTests {
  private let path = "GET /api/v1/chats/chat-1/requests"
  private let feedback = "/api/v1/chats/chat-1/question-feedback"

  private func store(_ server: PanelServer, _ desk: PanelDesk = PanelDesk()) -> BotRequestsStore {
    BotRequestsStore(botId: "b", access: PanelFixture.access(server), chatId: { _ in desk.chat }, isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  private func request(_ id: String, kind: String = "intent", status: String = "answered", answerable: Bool = false, unneeded: Bool? = false, extra: String = "") -> String {
    #"{"id":"\#(id)","kind":"\#(kind)","title":"Title \#(id)","response":"answer","status":"\#(status)","answerable":\#(answerable)\#(unneeded.map { #","unneeded":\#($0)"# } ?? "")\#(extra)}"#
  }

  private func page(_ rows: [String], next: Int? = nil, available: Bool = true) -> PanelServer.Answer {
    PanelFixture.ok(#"{"available":\#(available),"requests":[\#(rows.joined(separator: ","))],"total":\#(rows.count),"counts":{},"nextOffset":\#(next.map(String.init) ?? "null")}"#)
  }

  private func attention(_ items: String) throws -> AttentionSnapshot {
    try #require(AttentionSnapshot.decode(
      state: ProfileFixture.ok(#"{"bots":[{"id":"b","name":"Planner"},{"id":"z","name":"Other"}],"chats":[{"id":"chat-1","botId":"b","title":"Planner"},{"id":"chat-9","botId":"z","title":"Other"}],"attention":{"count":0}}"#).body,
      attention: ProfileFixture.ok(#"{"context":"work","items":[\#(items)],"chats":[],"unread":[],"received":[]}"#).body))
  }

  @Test func rowsCarryTheWebsWordsAndTheirCard() throws {
    let list = try #require(RequestList.decode(ProfileFixture.ok(#"{"available":true,"requests":[\#([request("intent-1", unneeded: nil), request("policy-2", kind: "policy", status: "denied", unneeded: nil), request("credential-3", kind: "credential", status: "saved", unneeded: nil), request("conversation-4", kind: "conversation", status: "superseded", extra: #","sourceEntryId":"12""#), request("odd-5", kind: "odd", status: "odd", unneeded: nil)].joined(separator: ","))],"total":5,"counts":{},"nextOffset":40}"#).body, chatId: "chat-1"))
    #expect(list.requests.map(\.line) == ["Question · Answered", "Permission · Declined", "Secure input · Provided", "Question in conversation · Replaced", "Request · odd"])
    #expect(list.requests.map(\.card) == ["intent-1", "policy-2", "credential-3", "message-12", "odd-5"])
    #expect(list.requests.map(\.offersFeedback) == [false, false, false, true, false] && list.next == 40)
    #expect(ConversationAnchor(card: "message-12") == .entry("12"))
  }

  @Test func theWaitingRowsAreThisBotsItemsAndItsOpenQuestions() throws {
    let snapshot = try attention(#"{"chatId":"chat-1","kind":"input","target":"intent-1","at":1794528000000},{"chatId":"chat-9","kind":"input","target":"intent-8","at":1794528000000},{"chatId":"chat-1","kind":"failure","target":"job-3","at":1794528000000},{"chatId":"chat-1","kind":"result","target":"child-9","at":1794528000000}"#)
    let list = try #require(RequestList.decode(ProfileFixture.ok(#"{"available":true,"requests":[\#([request("intent-1", status: "pending", answerable: true), request("conversation-4", kind: "conversation", status: "pending", answerable: true, extra: #","sourceEntryId":"12""#)].joined(separator: ","))],"total":2,"counts":{},"nextOffset":null}"#).body, chatId: "chat-1"))
    let shown = RequestSections(snapshot, botId: "b", botName: "Planner", list: list)
    #expect(shown.rows.map(\.anchor) == ["intent-1", "work-status", "message-12"] && shown.rows.last?.detail == "Needs your answer · Title conversation-4")
    #expect(shown.sections.map { RequestSections.count($0.section, $0.rows) } == [2, 1])
    #expect(RequestSections.request(for: shown.rows[0], in: list)?.id == "intent-1" && RequestSections.request(for: shown.rows[2], in: list)?.id == "conversation-4")
    #expect(RequestSections(snapshot, botId: "b", botName: "Planner", list: nil).rows.count == 2)
  }

  @Test func olderRequestsLoadAPageAtATimeAndARefreshKeepsThem() async throws {
    let server = PanelServer([path: [page([request("a")], next: 40), page([request("a")], next: 40), page([request("b"), request("a", unneeded: true)]), page([request("a")], next: 40), page([request("b")])]])
    let requests = store(server)
    await requests.refresh()
    #expect(requests.list?.past.map(\.id) == ["a"] && requests.list?.next == 40)
    await requests.loadMore()
    #expect(requests.list?.past.map(\.id) == ["a", "b"] && requests.list?.next == nil && requests.list?.requests.first?.unneeded == true)
    await requests.refresh()
    #expect(requests.list?.past.map(\.id) == ["a", "b"])
    #expect(await server.requests.compactMap { $0.url?.query }.suffix(2) == ["offset=0&limit=40", "offset=40&limit=40"])
    #expect(await server.posts.isEmpty)
  }

  @Test func lostFeedbackIsReadBackAndSentOnce() async throws {
    let server = PanelServer([path: [page([request("intent-1")]), page([request("intent-1", unneeded: true)])], "POST \(feedback)": [.lost]])
    let requests = store(server)
    await requests.refresh()
    let row = try #require(requests.list?.past.first)
    #expect(await requests.couldHaveFound(row) == .done)
    #expect(await requests.couldHaveFound(row) == .done)
    #expect(await server.posts == [feedback])
    #expect(try await server.body(feedback) == #"{"requestId":"intent-1"}"#)
  }

  @Test func refusedFeedbackKeepsTheReasonAndAnUnreadableOneIsNotCalledSaved() async throws {
    let server = PanelServer([path: [page([request("intent-1")])], "POST \(feedback)": [PanelFixture.refused("Question not found.", status: 404)]])
    let requests = store(server)
    await requests.refresh()
    #expect(await requests.couldHaveFound(try #require(requests.list?.past.first)) == .refused("Question not found."))
    #expect(requests.problems["intent-1"] == "Question not found.")

    let lost = store(PanelServer([path: [page([request("intent-1")]), .lost], "POST \(feedback)": [.lost]]))
    await lost.refresh()
    #expect(await lost.couldHaveFound(try #require(lost.list?.past.first)) == .refused(BotRequestsStore.unconfirmed))
  }

  @Test func aSharedBotHasNoLedgerAndAMovedChatSendsNothing() async throws {
    let shared = store(PanelServer([path: [page([request("intent-1")], available: false)]]))
    await shared.refresh()
    #expect(shared.list?.available == false && shared.list?.requests.isEmpty == true)

    let desk = PanelDesk()
    let server = PanelServer([path: [page([request("intent-1")])]])
    let requests = store(server, desk)
    await requests.refresh()
    let row = try #require(requests.list?.past.first)
    desk.chat = "chat-2"
    guard case .refused = await requests.couldHaveFound(row) else { Issue.record("Sent to another chat"); return }
    #expect(await server.posts.isEmpty)

    let none = PanelDesk()
    none.chat = nil
    let quiet = PanelServer([:])
    let empty = store(quiet, none)
    await empty.refresh()
    #expect(empty.list == RequestList.none)
    #expect(await quiet.requests.isEmpty)
  }

  @Test func signOutEndsTheListAndDropsALateAnswer() async throws {
    let desk = PanelDesk()
    let ended = store(PanelServer([path: [PanelFixture.signedOut]]), desk)
    await ended.refresh()
    #expect(desk.ended)

    let server = PanelServer([path: [page([request("intent-1")])], "POST \(feedback)": [PanelFixture.ok(#"{"requestId":"intent-1","unneeded":true}"#)]], holding: ["POST \(feedback)"])
    let requests = store(server)
    await requests.refresh()
    let row = try #require(requests.list?.past.first)
    async let change = requests.couldHaveFound(row)
    await server.waitForHold()
    requests.suspend()
    await server.release()
    #expect(await change == .dropped)
    #expect(requests.saving == nil)
  }
}

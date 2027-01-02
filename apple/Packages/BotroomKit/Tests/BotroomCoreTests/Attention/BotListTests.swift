import Foundation
import Testing
@testable import BotroomCore

private final class ListServer: HTTPClient, @unchecked Sendable {
  var state: [String: Any]
  var attention: [String: Any]
  var refused: Set<String> = []
  var firstShown = 1
  private(set) var posts: [(path: String, body: [String: Any])] = []
  private let lock = NSLock()

  init(state: [String: Any], attention: [String: Any]) {
    self.state = state
    self.attention = attention
  }

  func sent(_ path: String) -> [[String: Any]] { lock.withLock { posts.filter { $0.path == path }.map(\.body) } }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let path = request.url?.path ?? ""
    if request.httpMethod == "POST" {
      let body = (request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) }) as? [String: Any] ?? [:]
      lock.withLock { posts.append((path, body)) }
      return refused.contains(path) ? HTTPResult(status: 503, headers: [:], body: Data()) : ok(["saved": true, "marked": 1])
    }
    switch path {
    case "/api/v1/state": return ok(state)
    case "/api/v1/meetings": return ok(["meetings": []])
    case "/api/v1/people": return ok(["people": []])
    case "/api/v1/bots/pa/calls": return ok(["calls": []])
    case "/api/v1/attention": return ok(attention)
    case "/api/v1/workspace": return HTTPResult(status: 200, headers: [:], body: CardFixtures.workspace(policy: []))
    case let path where path.hasSuffix("/transcript"):
      let entry = request.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) }?.queryItems?.first { $0.name == "entry" }
      let shown = entry != nil ? 1...20 : firstShown...20
      let entries = shown.map { ["id": $0, "kind": "pi.assistant", "journalEntryId": "reply-\($0)", "model": [["role": "assistant", "content": "Reply \($0)", "timestamp": 1_790_000_000_000 + $0]]] as [String: Any] }
      return ok(["entries": entries, "receipts": shown.contains(12) ? [["id": 12, "messageKey": "[12,0]"]] : [], "docs": [:] as [String: Any],
                 "window": ["start": shown.lowerBound - 1, "total": 20, "firstId": shown.lowerBound, "lastId": 20, "hasEarlier": shown.lowerBound > 1, "hasLater": false]])
    default: return HTTPResult(status: 404, headers: [:], body: Data())
    }
  }

  private func ok(_ data: [String: Any]) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: try! JSONSerialization.data(withJSONObject: ["data": data, "meta": ["requestId": "r", "contractVersion": "1"]]))
  }
}

@MainActor @Suite struct BotListTests {
  private let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)

  private func bot(_ id: String, signal: String? = nil, waiting: [String: Any]? = nil) -> [String: Any] {
    ["id": id, "name": id.uppercased(), "roster": ["pinned": false, "pinOrder": NSNull(), "revision": 0, "signal": signal ?? NSNull() as Any, "waiting": waiting ?? NSNull() as Any,
                                                   "lastMessageAt": NSNull(), "lastMessageId": NSNull()] as [String: Any]]
  }

  private func chat(_ id: String, _ bot: String, kind: String?, group: String? = nil, status: String = "completed", canSend: Bool = true) -> [String: Any] {
    ["id": id, "botId": bot, "title": id, "busy": false, "canSend": canSend, "archived": false, "kind": kind ?? NSNull() as Any, "groupId": group ?? NSNull() as Any,
     "lastRunId": "run-\(id)", "lastRunStatus": status]
  }

  private func server(bots: [[String: Any]], chats: [[String: Any]], items: [[String: Any]] = [], count: Int = 0) -> ListServer {
    ListServer(state: ["bots": bots, "chats": chats, "attention": ["count": count]],
               attention: ["context": "ctx", "items": items, "chats": [], "unread": [], "received": []])
  }

  private func room(_ http: ListServer) async throws -> RoomStore {
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("list.example.com"), account: Account(id: "a", name: "A", email: "a@example.com")),
                         cookie: "fixture", client: RosterClient(http: http), cache: RosterCache(base: directory), transcripts: TranscriptClient(http: http),
                         commands: CommandClient(http: http), storageBase: directory, onSignedOut: {})
    await room.read()
    return room
  }

  private func wait(_ condition: () -> Bool) async throws {
    for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(20)) }
  }

  private static func waiting(_ label: String, _ chat: String, _ card: String?, count: Int = 1) -> [String: Any] {
    ["label": label, "count": count, "chatId": chat, "card": card ?? NSNull() as Any]
  }

  @Test func settingsAndActivityDistinguishEmptyFromUnloadedAndClearOnSignOut() async throws {
    let room = try await room(server(bots: [bot("pa")], chats: [chat("desk", "pa", kind: "desk")]))
    #expect(room.peopleDirectory == nil)
    #expect(room.callHistory["pa"] == nil)
    _ = await room.loadPeople(query: "filter")
    #expect(room.peopleDirectory == nil)
    _ = await room.loadPeople()
    #expect(room.peopleDirectory?.isEmpty == true)
    #expect(await room.refreshBotCalls(botId: "pa"))
    #expect(room.callHistory["pa"]?.isEmpty == true)
    #expect(room.callHistory["other"] == nil)
    #expect(room.meetingHistory["pa"] == nil)
    #expect(await room.refreshMeetings(botId: "pa"))
    #expect(room.meetingHistory["pa"]?.isEmpty == true)
    #expect(room.meetingHistory["other"] == nil)
    room.endSession()
    #expect(room.peopleDirectory == nil)
    #expect(room.callHistory.isEmpty)
    #expect(room.meetingHistory.isEmpty)
  }

  @Test func aHandoffsThreadTakesWritingAndAGroupsThreadDoesNot() async throws {
    let http = server(bots: [bot("pa")], chats: [chat("desk", "pa", kind: "desk"), chat("handoff", "pa", kind: nil),
                                                 chat("group", "pa", kind: "group", group: "g", canSend: false), chat("away", "pa", kind: nil, canSend: false)])
    let room = try await room(http)
    #expect(room.canWrite(inThread: "handoff"))
    #expect(!room.canWrite(inThread: "group"))
    #expect(!room.canWrite(inThread: "away"))
    #expect(!room.canWrite(inThread: "missing"))
    let composer = room.composer(forThread: "handoff", botId: "pa")
    #expect(composer.thread == "handoff")
    #expect(composer.botId == "pa")
    #expect(room.composer(forThread: "handoff", botId: "pa") === composer)
    #expect(room.composer(forBot: "pa") !== composer)
    #expect(room.composer(forBot: "pa").thread == nil)
  }

  @Test func aBotsConversationIsItsOwnAndNeverAnOlderHandoffOrGroupThread() async throws {
    let http = server(bots: [bot("pa")], chats: [chat("desk", "pa", kind: "desk"), chat("group", "pa", kind: "group", group: "g"), chat("handoff", "pa", kind: nil)])
    let room = try await room(http)
    #expect(room.chatIds == ["pa": "desk"])
    http.state["chats"] = [chat("group", "pa", kind: "group", group: "g")]
    await room.read()
    #expect(room.chatIds.isEmpty, "A bot with only a group thread has no conversation yet.")
  }

  @Test func aNewDeskMessageRefreshesThePreviewWhileAnotherThreadWaits() async throws {
    var desk = chat("desk", "pa", kind: "desk")
    desk["preview"] = "First message"
    let handoff = chat("handoff", "pa", kind: nil)
    let http = server(bots: [bot("pa", signal: "approval", waiting: Self.waiting("Needs your approval", "handoff", "policy-old"))],
                      chats: [desk, handoff])
    let room = try await room(http)
    #expect(room.bots.first?.preview == "First message")
    desk["preview"] = "Latest message"
    http.state["chats"] = [desk, handoff]
    room.apply(LiveEvent(type: "transcript.appended", epoch: "e", cursor: "1", resources: ["chatId": .string("desk")], data: nil))
    try await wait { room.bots.first?.preview == "Latest message" }
    #expect(room.bots.first?.preview == "Latest message")
    room.openPreview(botId: "pa")
    #expect(room.waitingThread == nil)
    #expect(room.openWaiting(botId: "pa", explicit: true)?.chatId == "handoff")
    await room.stop()
  }

  @Test func onlyTheWaitingActionTargetsTheCard() async throws {
    let http = server(bots: [bot("pa", signal: "approval", waiting: Self.waiting("Needs your approval · 2 waiting", "desk", "policy-old", count: 2))], chats: [chat("desk", "pa", kind: "desk")])
    let room = try await room(http)
    let conversation = try #require(room.conversation(forBot: "pa"))
    room.openPreview(botId: "pa")
    #expect(!conversation.landsOnTarget)
    #expect(room.openWaiting(botId: "pa", explicit: true) == nil)
    #expect(conversation.landsOnTarget)
    await conversation.open()
    let revision = conversation.revealRevision
    #expect(room.openWaiting(botId: "pa") == nil)
    try await Task.sleep(for: .milliseconds(80))
    #expect(conversation.revealRevision == revision, "A person who reads there does not move.")
  }

  @Test func aRequestToSignInToAnAppAgainOpensAppConnectionsAndNotTheConversation() async throws {
    let http = server(bots: [bot("pa", signal: "approval", waiting: Self.waiting("Needs you to sign in to an app again", "desk", "reconnect-r1"))],
                      chats: [chat("desk", "pa", kind: "desk")])
    let room = try await room(http)
    #expect(room.openWaiting(botId: "pa") == nil)
    #expect(room.appConnectionsAsked == 1)
    let conversation = try #require(room.conversation(forBot: "pa"))
    #expect(!conversation.landsOnTarget)
    room.arrive(botId: "pa", at: try #require(ConversationAnchor(card: "reconnect-r1")))
    #expect(room.appConnectionsAsked == 2 && conversation.revealError == nil)
  }

  @Test func aRequestToSignInToChatGPTAgainOpensModelsAndNotTheConversation() async throws {
    let http = server(bots: [bot("pa", signal: "approval", waiting: Self.waiting("Needs you to sign in to ChatGPT again", "desk", "chatgpt-s1"))],
                      chats: [chat("desk", "pa", kind: "desk")])
    let room = try await room(http)
    #expect(room.openWaiting(botId: "pa") == nil)
    #expect(room.modelsAsked == 1 && room.appConnectionsAsked == 0)
    let conversation = try #require(room.conversation(forBot: "pa"))
    #expect(!conversation.landsOnTarget)
  }

  @Test func openingABotWithANewReplyOpensAtTheLatestMessage() async throws {
    let items: [[String: Any]] = [["chatId": "desk", "kind": "result", "target": "received-12", "eventId": 12, "at": 1], ["chatId": "desk", "kind": "result", "target": "received-20", "eventId": 20, "at": 2]]
    let room = try await room(server(bots: [bot("pa", signal: "reply")], chats: [chat("desk", "pa", kind: "desk")], items: items))
    let conversation = try #require(room.conversation(forBot: "pa"))
    conversation.readingAnchor = "3/0"
    #expect(room.openWaiting(botId: "pa") == nil && !conversation.landsOnTarget)
    await conversation.open()
    #expect(conversation.readingAnchor == nil && conversation.revealedMessage == nil)
  }

  @Test(arguments: [1, 16]) func unreadMarkersBeforeAttentionRefresh(firstShown: Int) async throws {
    let items: [[String: Any]] = [12, 20].map { id in
      ["chatId": "desk", "kind": "result", "target": "received-\(id)", "eventId": id, "messageKey": "[\(id),0]", "at": id]
    }
    let http = server(bots: [bot("pa", signal: "reply")], chats: [chat("desk", "pa", kind: "desk")], items: items)
    http.firstShown = firstShown
    http.attention["chats"] = [["chatId": "desk", "botId": "pa", "unread": 2, "replies": 2, "failures": 0, "pending": 0, "actionable": 0]]
    let room = try await room(http)
    let conversation = try #require(room.conversation(forBot: "pa"))
    let attention = try #require(conversation.attention)
    _ = room.openWaiting(botId: "pa")
    await conversation.open()
    #expect(attention.divider?.entryId == (firstShown == 1 ? "12" : "20"))
    attention.previewVisible(["20/0"])
    #expect(attention.earlierUnreadCount == 1)
    await attention.recordVisible(["20/0"], pageReceipts: conversation.receipts, allowed: true)
    #expect(attention.earlierUnreadCount == 1)
    #expect(http.sent("/api/v1/attention/receipts").isEmpty)
    #expect(attention.showFirstUnread()?.entryId == "12")
  }

  @Test func cachedReceiptPlacesDividerOnReopen() async throws {
    let items: [[String: Any]] = [["chatId": "desk", "kind": "result", "target": "received-12", "eventId": 12]]
    let room = try await room(server(bots: [bot("pa", signal: "reply")], chats: [chat("desk", "pa", kind: "desk")], items: items))
    let conversation = try #require(room.conversation(forBot: "pa"))
    await conversation.open()
    conversation.close()
    _ = room.openWaiting(botId: "pa")
    #expect(conversation.attention?.divider?.entryId == "12")
    await conversation.open()
    await conversation.attention?.open(window: conversation.window)
    #expect(conversation.attention?.divider == nil)
    #expect(conversation.attention?.earlierUnreadCount == 0)
  }

  @Test func confirmingUnreadReceiptsClearsSnapshotAndSignalBeforeRefresh() async throws {
    let items: [[String: Any]] = [["chatId": "desk", "kind": "result", "target": "received-12", "eventId": 12, "at": 1], ["chatId": "desk", "kind": "result", "target": "received-20", "eventId": 20, "at": 2]]
    let http = server(bots: [bot("pa", signal: "reply")], chats: [chat("desk", "pa", kind: "desk")], items: items)
    http.attention["chats"] = [["chatId": "desk", "botId": "pa", "unread": 2, "replies": 2, "failures": 0, "pending": 0, "actionable": 0]]
    http.attention["unread"] = [["eventId": 12, "chatId": "desk", "messageKey": "[12,0]", "kind": "reply", "at": 1],
                                ["eventId": 20, "chatId": "desk", "messageKey": "[20,0]", "kind": "reply", "at": 2]]
    let room = try await room(http)
    let conversation = try #require(room.conversation(forBot: "pa"))
    #expect(room.openWaiting(botId: "pa") == nil)
    await conversation.open()
    await conversation.attention?.open(window: conversation.window)
    await conversation.attention?.recordVisible(["12/0"], pageReceipts: conversation.receipts, allowed: true)
    #expect(room.attention.snapshot?.firstUnreadReply(chatId: "desk") == "received-20")
    #expect(room.attention.snapshot?.items.first?.detail == "New reply · desk")
    #expect(room.bots.first?.roster?.signal == .reply)
    await conversation.attention?.recordVisible(["20/0"], pageReceipts: conversation.receipts, allowed: true)
    #expect(room.attention.snapshot?.firstUnreadReply(chatId: "desk") == nil)
    #expect(room.attention.snapshot?.items.isEmpty == true)
    #expect(room.bots.first?.roster?.signal == nil)
    conversation.close()
    #expect(room.openWaiting(botId: "pa") == nil)
    #expect(!conversation.landsOnTarget)
  }

  @Test func theFirstUnreadReplyIsFoundAboveTheNewestPage() async throws {
    let items: [[String: Any]] = [["chatId": "desk", "kind": "result", "target": "received-12", "eventId": 12, "at": 1]]
    let http = server(bots: [bot("pa", signal: "reply")], chats: [chat("desk", "pa", kind: "desk")], items: items)
    http.firstShown = 16
    http.attention["unread"] = [["eventId": 12, "chatId": "desk", "messageKey": "[12,0]", "kind": "reply", "at": 1] as [String: Any]]
    let room = try await room(http)
    let conversation = try #require(room.conversation(forBot: "pa"))
    #expect(room.openWaiting(botId: "pa") == nil)
    await conversation.open()
    await conversation.attention?.open(window: conversation.window)
    #expect(conversation.revealedMessage == nil)
    let target = try #require(conversation.attention?.showFirstUnread())
    await conversation.revealUnread(target)
    try await wait { conversation.revealedMessage == "12/0" }
    #expect(conversation.revealedMessage == "12/0" && conversation.revealError == nil)
  }

  @Test func aBotThatWaitsForNothingKeepsItsReadingPlace() async throws {
    let room = try await room(server(bots: [bot("pa")], chats: [chat("desk", "pa", kind: "desk")]))
    let conversation = try #require(room.conversation(forBot: "pa"))
    conversation.readingAnchor = "3/0"
    #expect(room.openWaiting(botId: "pa") == nil && !conversation.landsOnTarget)
    await conversation.open()
    #expect(conversation.readingAnchor == "3/0" && conversation.revealedMessage == nil)
  }

  @Test func openingAGroupThatWaitsLandsOnWhereItAsksAndOneThatDoesNotStaysPut() async throws {
    let desk = GroupDesk()
    await desk.rooms.read()
    desk.rooms.openWaiting("g1")
    let group = try #require(desk.rooms.conversation(for: "g1"))
    #expect(!group.isLanding)
    await desk.world.change("g1") { $0.card = "b1" }
    await desk.rooms.read()
    desk.rooms.openWaiting("g1")
    #expect(group.isLanding)
    await group.open()
    #expect(group.revealedMessage == "b1" && !group.isLanding)
  }

  @Test func aHandoffThatWaitsOpensItsOwnThreadAndAFailedOneIsSeenThere() async throws {
    let http = server(bots: [bot("chef", signal: "failure", waiting: Self.waiting("Couldn’t finish", "handoff", "work-status"))],
                      chats: [chat("desk", "chef", kind: "desk"), chat("handoff", "chef", kind: nil, status: "failed")])
    let room = try await room(http)
    #expect(room.openWaiting(botId: "chef") == WaitingThread(botId: "chef", chatId: "handoff", failure: "Couldn’t finish"))
    await room.attention.seeFailures(chatId: "handoff", chats: room.runChats)
    await room.attention.seeFailures(chatId: "handoff", chats: room.runChats)
    let seen = http.sent("/api/v1/attention/seen")
    #expect(seen.count == 1 && seen.first?["runId"] as? String == "run-handoff" && seen.first?["chatId"] as? String == "handoff")
    http.state["bots"] = [bot("chef", signal: "approval", waiting: Self.waiting("Needs your approval", "handoff", "policy-1"))]
    await room.read()
    #expect(room.openWaiting(botId: "chef") == WaitingThread(botId: "chef", chatId: "handoff"))
  }

  @Test func aFailedJobAndAFailedRunLeaveOnceTheirConversationIsSeen() async throws {
    let items: [[String: Any]] = [["chatId": "desk", "kind": "failure", "target": "job-7", "at": 1], ["chatId": "desk", "kind": "failure", "target": "work-status", "at": 2]]
    let http = server(bots: [bot("pa", signal: "failure", waiting: Self.waiting("A computer task didn’t finish · 2 waiting", "desk", "work-status", count: 2))], chats: [chat("desk", "pa", kind: "desk", status: "failed")], items: items)
    let room = try await room(http)
    await room.attention.seeFailures(chatId: "desk", chats: room.runChats)
    #expect(http.sent("/api/v1/attention/seen").compactMap { $0["runId"] as? String } == ["run-desk", "job-7"])
  }

  @Test func markAllReadReadsThroughTheNewestReplyAndEachGroupThroughWhatItShowed() async throws {
    let items: [[String: Any]] = [["chatId": "desk", "kind": "result", "target": "received-21", "eventId": 21, "at": 1], ["chatId": "desk", "kind": "input", "target": "policy-9", "at": 2]]
    let http = server(bots: [bot("pa", signal: "approval")], chats: [chat("desk", "pa", kind: "desk")], items: items)
    let room = try await room(http)
    #expect(room.attention.canMarkAllRead(groups: []))
    http.refused = ["/api/v1/attention/read-through"]
    await room.attention.markAllRead(groups: [])
    #expect(room.attention.markFailed)
    http.refused = []
    await room.attention.markAllRead(groups: [])
    #expect(!room.attention.markFailed)
    #expect(http.sent("/api/v1/attention/read-through").compactMap { $0["through"] as? Int } == [21, 21])
    http.attention["items"] = [] as [Any]
    await room.read()
    #expect(!room.attention.canMarkAllRead(groups: []))
    let group = try JSONDecoder().decode(GroupSummary.self, from: Data(#"{"id":"g","name":"G","archived":false,"persistent":false,"revision":1,"people":[],"bots":[],"preview":"","unread":2,"created":1,"lastActivity":1,"lastMessageId":9,"botReplyAt":1234}"#.utf8))
    let read = try JSONDecoder().decode(GroupSummary.self, from: Data(#"{"id":"r","name":"R","archived":false,"persistent":false,"revision":1,"people":[],"bots":[],"preview":"","unread":0,"created":1,"lastActivity":1,"lastMessageId":4,"botReplyAt":null}"#.utf8))
    #expect(room.attention.canMarkAllRead(groups: [group]))
    await room.attention.markAllRead(groups: [group, read])
    let marks = try #require(http.sent("/api/v1/attention/read-through").last?["groups"] as? [[String: Any]])
    #expect(marks.count == 1 && marks[0]["groupId"] as? String == "g" && marks[0]["through"] as? Int == 9 && marks[0]["replyAt"] as? Int == 1234)
  }

  @Test func theMenuBarCountsTheRowsAndLeadsWithWhatAsksThenWithAFailure() throws {
    func row(_ id: String, _ count: Int, _ signal: RosterSignal = .input, state: String = "idle") -> RosterBot {
      var bot = RosterBot(id: id, name: id, activity: BotActivity(state: state, needsYou: true, needsYouCount: 4))
      bot.roster = RosterPlacement(pinned: false, revision: 0, signal: count == 0 ? nil : signal,
                                   waiting: count == 0 ? nil : RosterWaiting(label: "Needs your answer", count: count, chatId: "c"))
      return bot
    }
    func group(_ signal: RosterSignal) throws -> GroupSummary {
      var made = try JSONDecoder().decode(GroupSummary.self, from: Data(#"{"id":"g","name":"Weekend","archived":false,"persistent":false,"revision":1,"people":[],"bots":["b"],"preview":"","unread":0,"created":1,"lastActivity":1}"#.utf8))
      made.roster = GroupRoster(signal: signal, waiting: RosterWaiting(label: "b asks you", count: 1, chatId: "t"))
      return made
    }
    let glance = MenuBarGlance(bots: [row("a", 0), row("b", 1), row("c", 2)], attentionCount: 3)
    #expect(glance.face?.id == "c" && glance.pose == .needsYou && glance.place == "c" && glance.count == 3)
    let failed = MenuBarGlance(bots: [row("a", 0), row("budget", 1, .failure)], attentionCount: 1)
    #expect(failed.face?.id == "budget" && failed.pose == .failed && failed.place == "budget", "A failure alone does not say it needs you.")
    let asks = MenuBarGlance(bots: [row("budget", 3, .failure), row("b", 0, state: "working")], groups: [try group(.input)], attentionCount: 4)
    #expect(asks.face?.id == "b" && asks.pose == .needsYou && asks.place == "Weekend", "A question in a group leads a failure, with the group's name.")
    let groupFailed = MenuBarGlance(bots: [row("b", 0, state: "working")], groups: [try group(.failure)], attentionCount: 1)
    #expect(groupFailed.pose == .failed && groupFailed.place == "Weekend")
    let calm = MenuBarGlance(bots: [row("a", 0), row("b", 0, state: "working")], attentionCount: 0)
    #expect(calm.face?.id == "b" && calm.pose == .working)
  }

  @Test func notificationsOfABotStayWhileItWaitsAnywhere() throws {
    let snapshot = try #require(AttentionSnapshot.decode(
      state: Data(#"{"data":{"bots":[{"id":"chef","name":"Chef"},{"id":"pa","name":"PA"}],"chats":[{"id":"t","botId":"chef","title":"Home"},{"id":"d","botId":"pa","title":"PA"}]}}"#.utf8),
      attention: Data(#"{"data":{"context":"c","chats":[],"items":[{"chatId":"t","kind":"escalation","target":"escalation-1","groupId":"g","reply":"t:1:0","at":1},{"chatId":"d","kind":"result","target":"received-1","eventId":1,"at":1}]}}"#.utf8)))
    #expect(snapshot.waitingBots == ["chef"])
  }
}

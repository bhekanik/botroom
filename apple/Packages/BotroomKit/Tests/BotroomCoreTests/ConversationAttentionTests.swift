import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ConversationAttentionTests {
  private func body(_ events: [(Int, String)], context: String = "session", count: Int? = nil, chat: String = "chat") -> String {
    let rows = events.map { id, entry in
      #"{"eventId":\#(id),"chatId":"\#(chat)","messageKey":"[\"\#(entry)\",0]","kind":"reply","at":null}"#
    }.joined(separator: ",")
    return #"{"data":{"context":"\#(context)","chats":[{"chatId":"chat","botId":"bot","unread":\#(count ?? events.count),"replies":\#(count ?? events.count),"failures":0,"pending":0,"actionable":0}],"items":[],"unread":[\#(rows)],"received":[\#(rows)]},\#(ScriptedCommands.meta)}"#
  }

  private func make(_ http: ScriptedCommands) -> ConversationAttention {
    ConversationAttention(chatId: "chat", address: try! BotroomAddress.parse("https://botroom.example"), cookie: "session", http: http)
  }

  private func window(_ ids: [String]) -> TranscriptWindow {
    ComposerFixture.window(ids.map { TranscriptMessage(id: "\($0)/0", entryId: $0, speaker: .bot, text: "A reply") })
  }

  @Test func dividerStaysAtTheVisitBoundaryAfterReceiptsAndNewReplies() async {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1,"a"),(2,"b")])), ScriptedCommands.ok(200, body([(3,"c")]))]
    http.replies["POST /api/v1/attention/receipts"] = [ScriptedCommands.ok(200, #"{"data":{"saved":true},\#(ScriptedCommands.meta)}"#)]
    let value = make(http)
    await value.open(window: window(["a","b"]))
    #expect(value.divider == MessageReference(entryId: "a", messageIndex: 0))
    #expect(http.count("POST /api/v1/attention/receipts") == 0)
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    await value.refresh(window: window(["a","b","c"]))
    #expect(value.divider == MessageReference(entryId: "a", messageIndex: 0))
    value.close()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(3,"c")]))]
    await value.open(window: window(["a","b","c"]))
    #expect(value.divider == MessageReference(entryId: "c", messageIndex: 0))
  }

  @Test func invisibleOrCoveredMessagesNeverPostAndAReadDoesNotReplay() async {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1,"a")]))]
    let value = make(http)
    await value.open(window: window(["a"]))
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: false)
    await value.recordVisible(["other/0"], pageReceipts: [], allowed: true)
    await value.recordVisible([], pageReceipts: [], allowed: true)
    #expect(http.count("POST /api/v1/attention/receipts") == 0)
    value.close()
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    #expect(http.count("POST /api/v1/attention/receipts") == 0)
  }

  @Test func failedAndInvalidSuccessKeepReceiptsEligibleForAnotherViewportCheck() async throws {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1,"a")]))]
    http.replies["POST /api/v1/attention/receipts"] = [.failure(.unreachable), ScriptedCommands.ok(200, #"{"data":{},\#(ScriptedCommands.meta)}"#), ScriptedCommands.ok(200, #"{"data":{"saved":true},\#(ScriptedCommands.meta)}"#)]
    let value = make(http)
    await value.open(window: window(["a"]))
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    #expect(value.receiptFailed)
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    #expect(value.receiptFailed)
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    #expect(!value.receiptFailed)
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    #expect(http.count("POST /api/v1/attention/receipts") == 3)
    let bodies = http.bodies("POST /api/v1/attention/receipts")
    let first = try #require(bodies.first)
    let original = try #require(JSONSerialization.jsonObject(with: first) as? NSDictionary)
    for sent in bodies { #expect(try JSONSerialization.jsonObject(with: sent) as? NSDictionary == original) }
  }

  @Test func anotherChatCannotSupplyAReceiptOrMoveTheDivider() async {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1,"a")], chat: "someone-else"))]
    let value = make(http)
    await value.open(window: window(["a"]))
    #expect(value.readFailed)
    #expect(value.divider == nil)
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    #expect(http.count("POST /api/v1/attention/receipts") == 0)
  }

}

private actor HeldAttention: HTTPClient {
  private var replies: [HTTPResult]
  private var held: CheckedContinuation<Void, Never>?
  private var arrival: CheckedContinuation<Void, Never>?
  private var didHold = false
  init(_ replies: [HTTPResult]) { self.replies = replies }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let result = replies.removeFirst()
    if !didHold {
      didHold = true
      await withCheckedContinuation { continuation in
        held = continuation
        arrival?.resume()
        arrival = nil
      }
    }
    return result
  }
  func wait() async {
    if held != nil { return }
    await withCheckedContinuation { arrival = $0 }
  }
  func release() { held?.resume(); held = nil }
}

extension ConversationAttentionTests {
  @Test func closingDropsAnOlderReadAndReopeningStartsAFreshVisit() async throws {
    let old = HTTPResult(status: 401, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Old session"}}"#.utf8))
    let fresh = HTTPResult(status: 200, headers: [:], body: Data(body([(2,"fresh")]).utf8))
    let http = HeldAttention([old, fresh])
    var signedOut = false
    let value = ConversationAttention(chatId: "chat", address: try BotroomAddress.parse("https://botroom.example"), cookie: "session", http: http,
                                      onSignedOut: { signedOut = true })
    let opening = Task { await value.open(window: window(["old"])) }
    await http.wait()
    value.close()
    await value.open(window: window(["fresh"]))
    await http.release()
    await opening.value
    for _ in 0..<100 where value.divider == nil { try await Task.sleep(for: .milliseconds(10)) }
    #expect(value.divider?.entryId == "fresh")
    #expect(!signedOut)
    #expect(!value.readFailed)
    value.invalidate()
  }

}


private actor GatedReceiptHTTP: HTTPClient {
  private var getReplies: [HTTPResult]
  private var postReplies: [HTTPResult]
  private var postBodies: [Data] = []
  private var holdPostIndex: Int?
  private var held: CheckedContinuation<Void, Never>?
  private var arrival: CheckedContinuation<Void, Never>?
  private var postCount = 0

  init(get: [HTTPResult], post: [HTTPResult], holdPostIndex: Int? = nil) {
    self.getReplies = get
    self.postReplies = post
    self.holdPostIndex = holdPostIndex
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.httpMethod == "POST" {
      let current = postCount
      postCount += 1
      if let body = request.httpBody { postBodies.append(body) }
      if holdPostIndex == current {
        await withCheckedContinuation { continuation in
          held = continuation
          arrival?.resume()
          arrival = nil
        }
      }
      return postReplies.removeFirst()
    }
    return getReplies.removeFirst()
  }

  func waitForHeldPost() async {
    if held != nil { return }
    await withCheckedContinuation { arrival = $0 }
  }

  func release() {
    held?.resume()
    held = nil
  }

  func sentEventIDs() -> [[Int]] {
    postBodies.compactMap { data in
      guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let ids = json["eventIds"] as? [Int] else { return nil }
      return ids
    }
  }
}

extension ConversationAttentionTests {
  @Test func visibleRepliesQueuedWhileReceiptWriteIsInFlightFlushInNextBatch() async throws {
    let saved = HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"saved":true},\#(ScriptedCommands.meta)}"#.utf8))
    let http = GatedReceiptHTTP(
      get: [HTTPResult(status: 200, headers: [:], body: Data(body([(1, "a"), (2, "b"), (3, "c")]).utf8))],
      post: [saved, saved],
      holdPostIndex: 0
    )
    let value = ConversationAttention(chatId: "chat", address: try BotroomAddress.parse("https://botroom.example"), cookie: "session", http: http)
    await value.open(window: window(["a", "b", "c"]))
    let firstWrite = Task { await value.recordVisible(["a/0"], pageReceipts: [], allowed: true) }
    await http.waitForHeldPost()
    await value.recordVisible(["b/0", "c/0"], pageReceipts: [], allowed: true)
    await http.release()
    await firstWrite.value
    #expect(await http.sentEventIDs() == [[1], [2, 3]])
  }

  @Test func landedTargetVisibleBeforeAttentionContextArrivesFlushesOnceOpened() async throws {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1, "a"), (2, "b")]))]
    http.replies["POST /api/v1/attention/receipts"] = [ScriptedCommands.ok(200, #"{"data":{"saved":true},\#(ScriptedCommands.meta)}"#)]
    let value = make(http)
    value.prepareVisit()
    await value.recordVisible(["a/0"], pageReceipts: [TranscriptReceipt(id: 1, messageKey: #"["a",0]"#)], allowed: true)
    #expect(http.count("POST /api/v1/attention/receipts") == 0)
    await value.open(window: window(["a", "b"]))
    #expect(http.count("POST /api/v1/attention/receipts") == 1)
    let sent = try #require(http.bodies("POST /api/v1/attention/receipts").first)
    let json = try #require(JSONSerialization.jsonObject(with: sent) as? [String: Any])
    #expect(json["eventIds"] as? [Int] == [1])
  }

  @Test func aReplySeenBeforeAttentionOpensIsReadAndKeepsTheDividerAtTheFirstUnreadOne() async throws {
    let openReply = HTTPResult(status: 200, headers: [:], body: Data(body([(1, "a"), (2, "z")]).utf8))
    let saved = HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"saved":true},\#(ScriptedCommands.meta)}"#.utf8))
    let http = GatedReceiptHTTP(get: [openReply], post: [saved])
    let value = ConversationAttention(chatId: "chat", address: try BotroomAddress.parse("https://botroom.example"), cookie: "session", http: http)
    value.prepareVisit()
    await value.recordVisible(["z/0"], pageReceipts: [], allowed: true)
    #expect(value.earlierUnreadCount == 0)
    await value.open(window: window(["a", "z"]))
    #expect(value.divider == MessageReference(entryId: "a", messageIndex: 0))
    #expect(value.earlierUnreadCount == 1)
    #expect(await http.sentEventIDs() == [[2]])
  }

  @Test func earlierUnreadCountsOnlyTheRepliesAboveTheViewAndLeavesOnceTheFirstIsSeen() async {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1, "a"), (2, "b"), (3, "c")])),
                                              ScriptedCommands.ok(200, body([(1, "a"), (2, "b"), (4, "d")]))]
    http.replies["POST /api/v1/attention/receipts"] = Array(repeating: ScriptedCommands.ok(200, #"{"data":{"saved":true},\#(ScriptedCommands.meta)}"#), count: 3)
    let value = make(http)
    await value.open(window: window(["a", "b", "c"]))
    #expect(value.earlierUnreadCount == 0, "Nothing is claimed before the view is measured.")
    await value.recordVisible(["c/0"], pageReceipts: [], allowed: true)
    #expect(value.earlierUnreadCount == 2)
    await value.refresh(window: window(["a", "b", "c", "d"]))
    #expect(value.earlierUnreadCount == 2, "A reply that arrives during the visit is below, not earlier.")
    await value.recordVisible(["b/0"], pageReceipts: [], allowed: true)
    #expect(value.earlierUnreadCount == 1)
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    #expect(value.earlierUnreadCount == 0)
  }

  @Test func aViewThatShowsNoReplyStillCountsTheEarlierOnes() async {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1, "a"), (2, "b")]))]
    let value = make(http)
    await value.open(window: window(["a", "b", "mine"]))
    await value.recordVisible([], pageReceipts: [], allowed: true)
    #expect(value.earlierUnreadCount == 2)
    #expect(http.count("POST /api/v1/attention/receipts") == 0)
  }

  @Test func showingTheFirstUnreadReplyReachesAboveTheLoadedWindowAndEndsTheCount() async {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1, "a"), (2, "b")], count: 240))]
    let value = make(http)
    await value.open(window: window(["b"]))
    await value.recordVisible([], pageReceipts: [], allowed: true)
    #expect(value.divider == MessageReference(entryId: "b", messageIndex: 0))
    #expect(value.earlierUnreadCount == 240, "The count is the server's and not the length of its list.")
    #expect(value.showFirstUnread() == MessageReference(entryId: "a", messageIndex: 0))
    #expect(value.divider == MessageReference(entryId: "a", messageIndex: 0))
    #expect(value.earlier == nil && value.earlierUnreadCount == 0)
  }

  private static let readThrough = "POST /api/v1/attention/read-through"
  private static let receipts = "POST /api/v1/attention/receipts"
  private static let marked = ScriptedCommands.ok(200, #"{"data":{"saved":true,"marked":2},\#(ScriptedCommands.meta)}"#)
  private static let saved = ScriptedCommands.ok(200, #"{"data":{"saved":true},\#(ScriptedCommands.meta)}"#)

  private func sent(_ http: ScriptedCommands, _ route: String) throws -> [[String: Any]] {
    try http.bodies(route).map { try #require(JSONSerialization.jsonObject(with: $0) as? [String: Any]) }
  }

  @Test func readingAllMarksTheConversationThroughItsNewestUnreadEventAndItsFailures() async throws {
    let http = ScriptedCommands()
    let page = body([(1, "a"), (2, "b"), (9, "z")], count: 41).replacingOccurrences(of: #""messageKey":"[\"b\",0]","kind":"reply""#, with: #""messageKey":"[\"b\",0]","kind":"failure""#)
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, page)]
    http.replies[Self.readThrough] = [Self.marked]
    http.replies[Self.receipts] = [Self.saved]
    var confirmed: [[Int]] = []
    let value = ConversationAttention(chatId: "chat", address: try BotroomAddress.parse("https://botroom.example"), cookie: "session", http: http,
                                      onReceipt: { confirmed.append($0) })
    await value.open(window: window(["z"]))
    #expect(value.showFirstUnread() == MessageReference(entryId: "a", messageIndex: 0))
    await value.readAll()
    let through = try sent(http, Self.readThrough)
    #expect(through.count == 1 && through[0]["through"] as? Int == 9 && through[0]["chatId"] as? String == "chat")
    #expect(try sent(http, Self.receipts).map { $0["eventIds"] as? [Int] } == [[2]])
    #expect(confirmed == [[1, 2, 9]])
    #expect(value.divider == MessageReference(entryId: "a", messageIndex: 0), "The divider stays for the visit.")
  }

  @Test func aReadingAllThatFailsIsSentAgainAfterTheNextRead() async throws {
    let http = ScriptedCommands()
    let page = body([(1, "a"), (2, "b")])
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, page), ScriptedCommands.ok(200, body([(1, "a"), (2, "b"), (3, "c")]))]
    http.replies[Self.readThrough] = [.failure(.unreachable), Self.marked]
    let value = make(http)
    await value.open(window: window(["a", "b"]))
    await value.readAll()
    #expect(value.receiptFailed)
    value.close()
    await value.open(window: window(["a", "b", "c"]))
    #expect(try sent(http, Self.readThrough).map { $0["through"] as? Int } == [2, 2], "A reply that came later stays unread.")
    #expect(!value.receiptFailed)
  }

  @Test func aReadingAllWithAnOldSessionReadsAgainAndRetriesOnce() async throws {
    let http = ScriptedCommands()
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, body([(1, "a")])), ScriptedCommands.ok(200, body([(1, "a")], context: "new"))]
    http.replies[Self.readThrough] = Array(repeating: ScriptedCommands.error(409, "stale_cursor"), count: 3)
    let value = make(http)
    await value.open(window: window(["a"]))
    await value.readAll()
    #expect(try sent(http, Self.readThrough).map { $0["context"] as? String } == ["session", "new"])
  }

  @Test func unreadEventPostsEvenWhenOmittedFromReceivedAndPageReceipts() async throws {
    let http = ScriptedCommands()
    let unreadOnly = #"{"data":{"context":"session","chats":[{"chatId":"chat","botId":"bot","unread":1,"replies":1,"failures":0,"pending":0,"actionable":0}],"items":[],"unread":[{"eventId":7,"chatId":"chat","messageKey":"[\"a\",0]","kind":"reply","at":null}],"received":[]},\#(ScriptedCommands.meta)}"#
    http.replies["GET /api/v1/attention"] = [ScriptedCommands.ok(200, unreadOnly)]
    http.replies["POST /api/v1/attention/receipts"] = [ScriptedCommands.ok(200, #"{"data":{"saved":true},\#(ScriptedCommands.meta)}"#)]
    let value = make(http)
    await value.open(window: window(["a"]))
    await value.recordVisible(["a/0"], pageReceipts: [], allowed: true)
    #expect(http.count("POST /api/v1/attention/receipts") == 1)
    let sent = try #require(http.bodies("POST /api/v1/attention/receipts").first)
    let json = try #require(JSONSerialization.jsonObject(with: sent) as? [String: Any])
    #expect(json["eventIds"] as? [Int] == [7])
  }
}

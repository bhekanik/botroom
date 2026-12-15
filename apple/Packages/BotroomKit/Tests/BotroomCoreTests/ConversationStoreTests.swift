import Foundation
import Testing
@testable import BotroomCore

enum RecordedTranscript {
  static let person = #"{"id":10526,"kind":"botroom.input","data":{"runId":"c5751f05","token":"t"},"model":[{"role":"user","content":"Reply with a short Markdown sample.","timestamp":1794566223178}],"conversationId":10520,"journalEntryId":"message-c5751f05"}"#
  static let reply = ##"{"id":10534,"model":[{"role":"assistant","content":[{"type":"text","text":"# Markdown Sample\n\n- Apple\n- Banana","textSignature":"{}"}],"api":"openai-responses","provider":"openai","model":"gpt-6-luna","usage":{"input":20820,"output":51},"stopReason":"stop","timestamp":1794566223270,"durationMs":3696}],"kind":"pi.assistant","conversationId":10520,"byTaskId":10528,"journalEntryId":"reply-c5751f05"}"##
  static let docsIdle = #"{"pi.agent":{"model":{"provider":"openai","modelId":"gpt-6-luna"}},"pi.live":{},"pi.inbox":{"items":[]}}"#
  static let docsWriting = ##"{"pi.live":{"run":{"taskId":10528,"inputs":[10527]},"generation":{"attempt":1,"message":{"role":"assistant","content":[{"type":"thinking","thinking":"…"},{"type":"text","text":"# Markdown"}]}}}}"##
  static let docsStarted = #"{"pi.live":{"run":{"taskId":10528,"inputs":[10527]},"generation":{"attempt":1}}}"#

  static func page(_ entries: [String], start: Int, total: Int, firstId: Int?, lastId: Int?, hasEarlier: Bool = false, hasLater: Bool = false, docs: String = docsIdle) -> HTTPResult {
    let first = firstId.map(String.init) ?? "null", last = lastId.map(String.init) ?? "null"
    let body = #"{"data":{"entries":[\#(entries.joined(separator: ","))],"window":{"start":\#(start),"total":\#(total),"firstId":\#(first),"lastId":\#(last),"hasEarlier":\#(hasEarlier),"hasLater":\#(hasLater)},"receipts":[],"docs":\#(docs)},"meta":{"requestId":"9f0c1c4e-1b1a-4c1e-9a77-6c5b9e0e0e01","contractVersion":"1"}}"#
    return HTTPResult(status: 200, headers: [:], body: Data(body.utf8))
  }

  static func person(_ id: Int, _ text: String, at ms: Double = 1794566223178) -> String {
    #"{"id":\#(id),"kind":"botroom.input","model":[{"role":"user","content":"\#(text)","timestamp":\#(ms)}]}"#
  }
}

final class ScriptedTranscripts: HTTPClient, @unchecked Sendable {
  var tail: [HTTPResult] = []
  var before: [String: HTTPResult] = [:]
  var after: [String: [HTTPResult]] = [:]
  private(set) var asked: [String] = []
  private let lock = NSLock()

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let items = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
    func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
    return lock.withLock {
      #expect(value("view") == "default")
      if let id = value("before") { asked.append("before \(id)"); return before[id] ?? Self.missing }
      if let id = value("after") {
        asked.append("after \(id)")
        guard var queue = after[id], !queue.isEmpty else { return Self.missing }
        let next = queue.removeFirst()
        after[id] = queue.isEmpty ? [next] : queue
        return next
      }
      asked.append("tail")
      guard !tail.isEmpty else { return Self.missing }
      return tail.count > 1 ? tail.removeFirst() : tail[0]
    }
  }

  static let missing = HTTPResult(status: 500, headers: [:], body: Data(#"{"error":{"code":"internal","message":"x"}}"#.utf8))
  static let stale = HTTPResult(status: 409, headers: [:], body: Data(#"{"error":{"code":"conflict","message":"The transcript changed."}}"#.utf8))
}

@Suite struct TranscriptPageTests {
  @Test func recordedDefaultViewDecodes() throws {
    let result = RecordedTranscript.page([RecordedTranscript.person, RecordedTranscript.reply], start: 0, total: 3, firstId: 10526, lastId: 10534)
    let page = try #require(TranscriptPage.decode(result.body))
    #expect(page.messages.map(\.speaker) == [.person, .bot])
    #expect(page.messages[0].text == "Reply with a short Markdown sample.")
    #expect(page.messages[1].text == "# Markdown Sample\n\n- Apple\n- Banana")
    #expect(page.messages[1].entryId == "10534")
    #expect(page.window == .init(start: 0, total: 3, firstId: "10526", lastId: "10534", hasEarlier: false, hasLater: false))
    #expect(page.liveText == nil)
  }

  @Test func aFailedReplyIsAFailureRowAndUnknownRowsAreLeftOut() throws {
    let failed = #"{"id":7,"model":[{"role":"assistant","content":[],"stopReason":"error","errorMessage":"The model provider is not reachable."}]}"#
    let card = #"{"id":8,"model":[{"role":"toolResult","toolCallId":"c1","content":[{"type":"text","text":"{}"}]}]}"#
    let page = try #require(TranscriptPage.decode(RecordedTranscript.page([failed, card], start: 0, total: 2, firstId: 7, lastId: 8).body))
    #expect(page.messages.count == 1)
    #expect(page.messages[0].failure == "The model provider is not reachable.")
  }

}

@MainActor
@Suite struct ConversationStoreTests {
  let address = try! BotroomAddress.parse("botroom.example.com")

  func store(_ server: ScriptedTranscripts) -> ConversationStore {
    ConversationStore(chatId: "10520.0", address: address, cookie: "tok", client: TranscriptClient(http: server), minimumGap: .zero)
  }

  @Test func opensOnTheTailAndPagesBackKeepingOrder() async {
    let server = ScriptedTranscripts()
    server.tail = [RecordedTranscript.page([RecordedTranscript.person(300, "three")], start: 300, total: 301, firstId: 300, lastId: 300, hasEarlier: true)]
    server.before["300"] = RecordedTranscript.page([RecordedTranscript.person(200, "one"), RecordedTranscript.person(250, "two")], start: 200, total: 301, firstId: 200, lastId: 299, hasEarlier: false)
    let conversation = store(server)
    await conversation.open()
    #expect(conversation.window?.messages.map(\.text) == ["three"])
    await conversation.loadEarlier()
    #expect(conversation.window?.messages.map(\.text) == ["one", "two", "three"])
    #expect(conversation.window?.hasEarlier == false)
    #expect(conversation.window?.start == 200)
    await conversation.loadEarlier()
    #expect(server.asked == ["tail", "before 300"])
  }

  @Test func followsTheTailAndTheLiveReplyBecomesTheMessage() async {
    let server = ScriptedTranscripts()
    server.tail = [RecordedTranscript.page([RecordedTranscript.person], start: 0, total: 2, firstId: 10526, lastId: 10529, docs: RecordedTranscript.docsWriting)]
    let conversation = store(server)
    await conversation.open()
    #expect(conversation.window?.liveText == "# Markdown")
    server.after["10529"] = [RecordedTranscript.page([RecordedTranscript.reply], start: 2, total: 3, firstId: 10534, lastId: 10534)]
    await conversation.sync()
    #expect(conversation.window?.liveText == nil)
    #expect(conversation.window?.messages.map(\.speaker) == [.person, .bot])
    #expect(conversation.window?.lastId == "10534")
    server.after["10534"] = [RecordedTranscript.page([], start: 3, total: 3, firstId: nil, lastId: nil)]
    await conversation.sync()
    #expect(conversation.window?.messages.count == 2)
    #expect(server.asked == ["tail", "after 10529", "after 10534"])
  }

  @Test func aStaleCursorReadsTheTailAgain() async throws {
    let server = ScriptedTranscripts()
    server.tail = [
      RecordedTranscript.page([RecordedTranscript.person(5, "old")], start: 0, total: 1, firstId: 5, lastId: 5),
      RecordedTranscript.page([RecordedTranscript.person(9, "new")], start: 0, total: 1, firstId: 9, lastId: 9),
    ]
    server.after["5"] = [ScriptedTranscripts.stale]
    let conversation = store(server)
    await conversation.open()
    await conversation.sync()
    try await waitUntil { conversation.window?.messages.map(\.text) == ["new"] }
  }

  @Test func aSignedOutReadEndsTheSignIn() async {
    let server = ScriptedTranscripts()
    server.tail = [FakeServer.authRequired]
    var ended = false
    let conversation = ConversationStore(chatId: "c", address: address, cookie: "tok", client: TranscriptClient(http: server), minimumGap: .zero) { ended = true }
    await conversation.open()
    #expect(ended)
    #expect(conversation.window == nil)
  }

  func waitUntil(_ condition: @MainActor () -> Bool) async throws {
    for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(10)) }
    #expect(condition())
  }
}

@MainActor
@Suite struct RoomConversationTests {
  let profile = ConnectionProfile(address: try! BotroomAddress.parse("botroom.example.com"), account: Account(id: "u1", name: "BK", email: "bk@example.com"))

  @Test func theRosterReadMapsBotsToTheirConversationAndEventsReachTheOpenOne() async throws {
    let roster = FakeServer()
    roster.replies = ["GET /api/v1/state": HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"b1","name":"ButlerBot"},{"id":"b2","name":"PA"}],"chats":[{"id":"10520.0","botId":"b1","title":"","busy":false,"canSend":true,"archived":false},{"id":"9.0","botId":"b2","title":"","busy":false,"canSend":true,"archived":true}],"selected":null,"view":null},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))]
    let transcripts = ScriptedTranscripts()
    transcripts.tail = [RecordedTranscript.page([RecordedTranscript.person], start: 0, total: 1, firstId: 10526, lastId: 10526)]
    transcripts.after["10526"] = [RecordedTranscript.page([RecordedTranscript.reply], start: 1, total: 2, firstId: 10534, lastId: 10534)]
    let cache = RosterCache(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
    let room = RoomStore(profile: profile, cookie: "tok", client: RosterClient(http: roster), cache: cache,
                         transcripts: TranscriptClient(http: transcripts)) {}
    await room.read()
    #expect(room.chatIds == ["b1": "10520.0"])
    #expect(room.conversation(forBot: "b2") == nil)
    let conversation = try #require(room.conversation(forBot: "b1"))
    #expect(room.conversation(forBot: "b1") === conversation)
    await conversation.open()
    room.apply(LiveEvent(type: "transcript.live", epoch: "e1", cursor: "7", resources: ["chatId": .string("10520.0")], data: nil))
    for _ in 0..<100 where conversation.window?.messages.count != 2 { try await Task.sleep(for: .milliseconds(10)) }
    #expect(conversation.window?.messages.count == 2)
  }
}

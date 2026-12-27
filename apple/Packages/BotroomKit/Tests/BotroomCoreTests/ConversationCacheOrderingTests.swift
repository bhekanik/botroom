import Foundation
import Testing
@testable import BotroomCore

private actor CacheReadGate: HTTPClient {
  private var current: HTTPResult
  private var holdNext = false
  private var pending: (CheckedContinuation<HTTPResult, Never>, HTTPResult)?
  private var arrival: CheckedContinuation<Void, Never>?
  init(_ current: HTTPResult) { self.current = current }
  func reply(_ value: HTTPResult) { current = value }
  func hold() { holdNext = true }
  func waitForRead() async {
    if pending != nil { return }
    await withCheckedContinuation { arrival = $0 }
  }
  func release() {
    let held = pending
    pending = nil
    if let held { held.0.resume(returning: held.1) }
  }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/attention" { return ScriptedTranscripts.missing }
    guard holdNext else { return current }
    holdNext = false
    let captured = current
    return await withCheckedContinuation { continuation in
      pending = (continuation, captured)
      arrival?.resume()
      arrival = nil
    }
  }
}

private actor CacheQuietStream: LiveStream {
  func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) {}
  func stop() {}
}

private actor ClosedChatServer: HTTPClient {
  enum Answer: Sendable { case reply(HTTPResult), offline }
  private let answers: [String: Answer]
  private(set) var asked: [String] = []
  init(_ answers: [String: Answer]) { self.answers = answers }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let chatId = request.url?.pathComponents[4] ?? ""
    asked.append(chatId)
    switch answers[chatId] {
    case .reply(let result): return result
    case .offline, nil: throw .offline
    }
  }
}

private enum ClearedAnswer: CaseIterable, Sendable {
  case staleCursor, emptyTranscript, sameIdAtAnEarlierPosition
  var result: HTTPResult {
    switch self {
    case .staleCursor: ScriptedTranscripts.stale
    case .emptyTranscript: RecordedTranscript.page([], start: 0, total: 0, firstId: nil, lastId: nil)
    case .sameIdAtAnEarlierPosition: RecordedTranscript.page([], start: 1, total: 1, firstId: nil, lastId: nil)
    }
  }
}

private enum KeptAnswer: CaseIterable, Sendable {
  case unchanged, newMessage, networkFailure, serverFailure
  var answer: ClosedChatServer.Answer {
    switch self {
    case .unchanged: .reply(RecordedTranscript.page([], start: 3, total: 3, firstId: nil, lastId: nil))
    case .newMessage: .reply(RecordedTranscript.page([RecordedTranscript.person(31, "New")], start: 3, total: 4, firstId: 31, lastId: 31, hasEarlier: true))
    case .networkFailure: .offline
    case .serverFailure: .reply(ScriptedTranscripts.missing)
    }
  }
}

private enum CheckTrigger: CaseIterable, Sendable { case connect, chatUpdated }

@MainActor @Suite struct ClosedConversationCacheTests {
  private let profile = ConnectionProfile(address: try! BotroomAddress.parse("cache.example.com"),
                                           account: Account(id: "cache", name: "Cache", email: "cache@example.com"))

  private struct Fixture {
    let room: RoomStore
    let cache: TranscriptCache
    let directory: URL
  }

  private func fixture(_ server: ClosedChatServer, chats: [String]) async throws -> Fixture {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let roster = RosterCache(base: directory)
    let cache = roster.transcripts(partition: profile.partition)
    let saved = try #require(TranscriptPage.decode(RecordedTranscript.page([RecordedTranscript.person(30, "Old words")],
      start: 2, total: 3, firstId: 30, lastId: 30, hasEarlier: true).body))
    for chat in chats { #expect(cache.save([saved], chatId: chat)) }
    let bots = chats.map { #"{"id":"bot-\#($0)","name":"B"}"# }.joined(separator: ",")
    let rows = chats.map { #"{"id":"\#($0)","botId":"bot-\#($0)"}"# }.joined(separator: ",")
    let http = FakeServer()
    http.replies = ["GET /api/v1/state": HTTPResult(status: 200, headers: [:], body: Data(
      #"{"data":{"bots":[\#(bots)],"chats":[\#(rows)]},"meta":{"requestId":"cache"}}"#.utf8))]
    let room = RoomStore(profile: profile, cookie: "fixture", client: RosterClient(http: http), cache: roster,
                         transcripts: TranscriptClient(http: server), storageBase: directory,
                         onSignedOut: {})
    await room.read()
    return Fixture(room: room, cache: cache, directory: directory)
  }

  private func chatUpdated(_ chatId: String) -> LiveEvent {
    LiveEvent(type: "chat.updated", epoch: "e", cursor: "1", resources: ["chatId": .string(chatId)], data: nil)
  }

  private func eventually(_ condition: () async -> Bool) async -> Bool {
    for _ in 0..<300 {
      if await condition() { return true }
      try? await Task.sleep(for: .milliseconds(10))
    }
    return await condition()
  }

  @Test(arguments: CheckTrigger.allCases, [ClearedAnswer.staleCursor, .emptyTranscript])
  private func aClosedChatClearedElsewhereLosesItsCache(trigger: CheckTrigger, answer: ClearedAnswer) async throws {
    let server = ClosedChatServer(["c": .reply(answer.result)])
    let setup = try await fixture(server, chats: ["c"])
    defer { try? FileManager.default.removeItem(at: setup.directory) }
    switch trigger {
    case .connect: setup.room.handle(.opened)
    case .chatUpdated: setup.room.apply(chatUpdated("c"))
    }
    #expect(await eventually { setup.cache.load(chatId: "c") == nil })
    await setup.room.stop()
  }

  @Test(arguments: KeptAnswer.allCases)
  private func onlyADefiniteAnswerRemovesACache(answer: KeptAnswer) async throws {
    let server = ClosedChatServer(["a-kept": answer.answer, "z-cleared": .reply(ScriptedTranscripts.stale)])
    let setup = try await fixture(server, chats: ["a-kept", "z-cleared"])
    defer { try? FileManager.default.removeItem(at: setup.directory) }
    setup.room.handle(.opened)
    #expect(await eventually { setup.cache.load(chatId: "z-cleared") == nil })
    let kept = answer == .newMessage ? "New" : "Old words"
    #expect(await eventually { setup.cache.load(chatId: "a-kept")?.window.messages.last?.text == kept })
    #expect(await Set(server.asked) == ["a-kept", "z-cleared"])
    #expect(setup.cache.load(chatId: "a-kept")?.window.messages.first?.text == "Old words")
    await setup.room.stop()
  }

}

@MainActor @Suite struct ConversationCacheOrderingTests {
  private let profile = ConnectionProfile(address: try! BotroomAddress.parse("cache.example.com"),
                                           account: Account(id: "cache", name: "Cache", email: "cache@example.com"))
  private func state(chat: String? = "c", removed: Bool = false) -> HTTPResult {
    let bots = removed ? "" : #"{"id":"b","name":"B"}"#
    let chats = chat.map { #"{"id":"\#($0)","botId":"b"}"# } ?? ""
    return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[\#(bots)],"chats":[\#(chats)]},"meta":{"requestId":"cache"}}"#.utf8))
  }

  @Test(arguments: [false, true])
  func aLateTranscriptCannotRecreateACacheAfterRemovalOrSignOut(signOut: Bool) async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let roster = RosterCache(base: directory)
    let cached = try #require(TranscriptPage.decode(RecordedTranscript.page([RecordedTranscript.person(1, "Cached")],
      start: 0, total: 1, firstId: 1, lastId: 1).body))
    #expect(roster.transcripts(partition: profile.partition).save([cached], chatId: "c"))
    let http = FakeServer()
    http.replies = ["GET /api/v1/state": state()]
    let gate = CacheReadGate(RecordedTranscript.page([RecordedTranscript.person(2, "Late response")],
      start: 1, total: 2, firstId: 2, lastId: 2))
    let room = RoomStore(profile: profile, cookie: "fixture", client: RosterClient(http: http), cache: roster,
                         transcripts: TranscriptClient(http: gate), storageBase: directory, onSignedOut: {})
    await room.read()
    let conversation = try #require(room.conversation(forBot: "b"))
    await gate.hold()
    let read = Task { await conversation.open() }
    await gate.waitForRead()
    if signOut {
      room.endSession()
      roster.wipe(partition: profile.partition)
    } else {
      http.replies = ["GET /api/v1/state": state(chat: nil, removed: true)]
      await room.read()
      #expect(room.conversation(forBot: "b") == nil)
    }
    await gate.release()
    await read.value
    #expect(roster.transcripts(partition: profile.partition).load(chatId: "c") == nil)
    #expect(conversation.window?.messages.last?.text == "Cached")
    await room.stop()
  }

}

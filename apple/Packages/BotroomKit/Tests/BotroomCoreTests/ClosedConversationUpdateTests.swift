import Foundation
import Testing
@testable import BotroomCore

private actor GrowingChats: HTTPClient {
  private var entries: [String: [Int]]
  private(set) var asked: [String] = []
  private var held: Set<String> = []
  private var waiting: [CheckedContinuation<Void, Never>] = []

  init(_ entries: [String: [Int]]) { self.entries = entries }

  func add(_ id: Int, to chatId: String) { entries[chatId, default: []].append(id) }
  func forgetAsked() { asked = [] }
  func hold(_ chatId: String) { held.insert(chatId) }
  func release() {
    held = []
    let resumed = waiting
    waiting = []
    for continuation in resumed { continuation.resume() }
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    guard let url = request.url, url.path.hasSuffix("/transcript") else { return ScriptedTranscripts.missing }
    let chatId = url.pathComponents[4]
    let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let after = items.first { $0.name == "after" }?.value.flatMap(Int.init)
    let limit = items.first { $0.name == "limit" }?.value.flatMap(Int.init) ?? 100
    asked.append(after.map { "\(chatId) after \($0)" } ?? "\(chatId) tail")
    let all = entries[chatId] ?? []
    if held.contains(chatId) { await withCheckedContinuation { waiting.append($0) } }
    let start = after.flatMap { id in all.firstIndex(of: id).map { $0 + 1 } } ?? max(0, all.count - limit)
    let shown = Array(all[start...].prefix(limit))
    return RecordedTranscript.page(shown.map { RecordedTranscript.person($0, "Message \($0)") }, start: start, total: all.count,
                                   firstId: shown.first, lastId: shown.last, hasEarlier: start > 0, hasLater: start + shown.count < all.count)
  }
}

private actor SilentStream: LiveStream {
  func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) {}
  func stop() {}
}

@MainActor @Suite struct ClosedConversationUpdateTests {
  private let profile = ConnectionProfile(address: try! BotroomAddress.parse("updates.example.com"),
                                          account: Account(id: "updates", name: "Updates", email: "updates@example.com"))

  private func makeRoom(_ server: GrowingChats, chats: [String], directory: URL) -> RoomStore {
    let bots = chats.map { #"{"id":"bot-\#($0)","name":"B"}"# }.joined(separator: ",")
    let rows = chats.map { #"{"id":"\#($0)","botId":"bot-\#($0)"}"# }.joined(separator: ",")
    let http = FakeServer()
    http.replies = ["GET /api/v1/state": HTTPResult(status: 200, headers: [:], body: Data(
      #"{"data":{"bots":[\#(bots)],"chats":[\#(rows)]},"meta":{"requestId":"updates"}}"#.utf8))]
    return RoomStore(profile: profile, cookie: "fixture", client: RosterClient(http: http), cache: RosterCache(base: directory),
                     transcripts: TranscriptClient(http: server), openStream: { _, _ in SilentStream() }, storageBase: directory, onSignedOut: {})
  }

  private func folder() -> URL { FileManager.default.temporaryDirectory.appending(path: UUID().uuidString) }

  private func appended(_ chatId: String) -> LiveEvent {
    LiveEvent(type: "transcript.appended", epoch: "e", cursor: "1", resources: ["chatId": .string(chatId)], data: nil)
  }

  private func eventually(_ condition: () async -> Bool) async -> Bool {
    for _ in 0..<300 {
      if await condition() { return true }
      try? await Task.sleep(for: .milliseconds(10))
    }
    return await condition()
  }

  private func newest(_ room: RoomStore, _ chatId: String) -> String? {
    room.conversation(chatId: chatId).window?.messages.last?.text
  }

  private func saved(_ directory: URL, _ chatId: String) -> String? {
    RosterCache(base: directory).transcripts(partition: profile.partition).load(chatId: chatId)?.window.messages.last?.text
  }

  @Test func connectingFillsEveryBotSoAFirstOpenAlreadyHoldsTheNewestMessage() async throws {
    let directory = folder()
    defer { try? FileManager.default.removeItem(at: directory) }
    let chats = (1...6).map { "c\($0)" }
    let server = GrowingChats(Dictionary(uniqueKeysWithValues: chats.map { ($0, [1, 2]) }))
    let room = makeRoom(server, chats: chats, directory: directory)
    await room.read()
    room.handle(.opened)
    #expect(await eventually { chats.allSatisfy { saved(directory, $0) == "Message 2" } })
    #expect(newest(room, "c6") == "Message 2", "The newest message must be there before the chat reads anything itself.")
    await room.stop()
  }

  @Test func aMessageForAClosedChatIsThereBeforeTheChatOpensAgain() async throws {
    let directory = folder()
    defer { try? FileManager.default.removeItem(at: directory) }
    let server = GrowingChats(["c": [1]])
    let room = makeRoom(server, chats: ["c"], directory: directory)
    await room.read()
    let conversation = room.conversation(chatId: "c")
    await conversation.open()
    conversation.close()
    await server.add(2, to: "c")
    room.apply(appended("c"))
    #expect(await eventually { conversation.window?.messages.map(\.text) == ["Message 1", "Message 2"] })
    #expect(saved(directory, "c") == "Message 2")
    #expect(!conversation.isFresh)
    await room.stop()
  }

  @Test func aBurstDuringOneReadStillEndsOnTheNewestMessage() async throws {
    let directory = folder()
    defer { try? FileManager.default.removeItem(at: directory) }
    let server = GrowingChats(["c": [1]])
    let room = makeRoom(server, chats: ["c"], directory: directory)
    await room.read()
    room.handle(.opened)
    #expect(await eventually { saved(directory, "c") == "Message 1" })
    await server.hold("c")
    await server.forgetAsked()
    await server.add(2, to: "c")
    room.apply(appended("c"))
    #expect(await eventually { await server.asked.count == 1 })
    await server.add(3, to: "c")
    room.apply(appended("c"))
    room.apply(appended("c"))
    await server.release()
    #expect(await eventually { saved(directory, "c") == "Message 3" })
    #expect(await Array(server.asked.prefix(2)) == ["c after 1", "c after 2"])
    #expect(await server.asked.count <= 3, "Events that arrive during a read share the next one.")
    await room.stop()
  }

  @Test func leavingWhileAReadRunsDoesNotLoseTheMessage() async throws {
    let directory = folder()
    defer { try? FileManager.default.removeItem(at: directory) }
    let server = GrowingChats(["c": [1]])
    let room = makeRoom(server, chats: ["c"], directory: directory)
    await room.read()
    let conversation = room.conversation(chatId: "c")
    await conversation.open()
    await server.forgetAsked()
    await server.hold("c")
    await server.add(2, to: "c")
    room.apply(appended("c"))
    #expect(await eventually { await server.asked.count == 1 })
    conversation.close()
    await server.release()
    #expect(await eventually { conversation.window?.messages.last?.text == "Message 2" })
    await room.stop()
  }

  @Test func aLongAbsenceSkipsToTheNewestPage() async throws {
    let directory = folder()
    defer { try? FileManager.default.removeItem(at: directory) }
    let server = GrowingChats(["c": [1]])
    let room = makeRoom(server, chats: ["c"], directory: directory)
    await room.read()
    room.handle(.opened)
    #expect(await eventually { saved(directory, "c") == "Message 1" })
    for id in 2...350 { await server.add(id, to: "c") }
    await server.forgetAsked()
    room.apply(appended("c"))
    #expect(await eventually { saved(directory, "c") == "Message 350" })
    #expect(await server.asked == ["c after 1", "c tail"])
    #expect(newest(room, "c") == "Message 350")
    #expect(room.conversation(chatId: "c").window?.hasEarlier == true)
    await room.stop()
  }

  @Test func aPushRefreshesTheChatWhileTheAppIsInTheBackground() async throws {
    let directory = folder()
    defer { try? FileManager.default.removeItem(at: directory) }
    let server = GrowingChats(["c": [1], "other": [1]])
    let room = makeRoom(server, chats: ["c", "other"], directory: directory)
    await room.start()
    room.handle(.opened)
    let conversation = room.conversation(chatId: "c")
    await conversation.open()
    #expect(await eventually { saved(directory, "other") == "Message 1" })
    await room.stop()
    await server.add(2, to: "c")
    await server.add(2, to: "other")
    await room.catchUp(chatId: "other")
    #expect(saved(directory, "other") == "Message 2")
    #expect(saved(directory, "c") == "Message 1")
    await room.catchUp()
    #expect(conversation.window?.messages.last?.text == "Message 2", "The chat left on screen must be current when the app returns.")
    #expect(!room.hasFreshSnapshot, "A background read must not let the app act as if it were connected.")
  }

  @Test func nothingIsReadOrSavedAfterSignOut() async throws {
    let directory = folder()
    defer { try? FileManager.default.removeItem(at: directory) }
    let server = GrowingChats(["c": [1]])
    let room = makeRoom(server, chats: ["c"], directory: directory)
    await room.read()
    await server.hold("c")
    let refresh = Task { await room.catchUp() }
    #expect(await eventually { await server.asked.count == 1 })
    room.endSession()
    RosterCache(base: directory).wipe(partition: profile.partition)
    await server.release()
    await refresh.value
    #expect(saved(directory, "c") == nil)
    await server.forgetAsked()
    await room.catchUp()
    #expect(await server.asked.isEmpty)
  }
}

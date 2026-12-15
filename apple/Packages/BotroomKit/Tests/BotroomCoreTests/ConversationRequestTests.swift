import Foundation
import Testing
@testable import BotroomCore

private actor TranscriptRequests: HTTPClient {
  var replies: [String: HTTPResult]
  let heldCursor: String?
  private var held: CheckedContinuation<Void, Never>?
  private var arrival: CheckedContinuation<Void, Never>?
  private var didHold = false
  private(set) var cursors: [String] = []
  private(set) var active = 0
  private(set) var maximumActive = 0

  init(_ replies: [String: HTTPResult], holding: String? = nil) {
    self.replies = replies
    self.heldCursor = holding
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let query = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let cursor = query.first { $0.name == "after" || $0.name == "before" }.map { "\($0.name) \($0.value!)" } ?? "tail"
    cursors.append(cursor)
    active += 1
    maximumActive = max(active, maximumActive)
    defer { active -= 1 }
    let reply = replies[cursor] ?? ScriptedTranscripts.missing
    if cursor == heldCursor, !didHold {
      didHold = true
      await withCheckedContinuation { continuation in
        held = continuation
        arrival?.resume()
        arrival = nil
      }
    }
    return reply
  }

  func waitForHeldRead() async {
    if held != nil { return }
    await withCheckedContinuation { arrival = $0 }
  }

  func release() { held?.resume(); held = nil }
  func replace(_ cursor: String, with reply: HTTPResult) { replies[cursor] = reply }
}

@MainActor
@Suite struct ConversationRequestTests {
  let address = try! BotroomAddress.parse("botroom.example.com")

  @Test func prependAndReopenWaitForTheForwardRead() async {
    let server = TranscriptRequests([
      "tail": RecordedTranscript.page([RecordedTranscript.person(300, "held")], start: 300, total: 301, firstId: 300, lastId: 300, hasEarlier: true),
      "before 300": RecordedTranscript.page([RecordedTranscript.person(200, "earlier")], start: 200, total: 302, firstId: 200, lastId: 299),
      "after 300": RecordedTranscript.page([RecordedTranscript.person(400, "new")], start: 301, total: 302, firstId: 400, lastId: 400),
      "after 400": RecordedTranscript.page([], start: 302, total: 302, firstId: nil, lastId: nil),
    ], holding: "after 300")
    let conversation = ConversationStore(chatId: "c", address: address, cookie: "c", client: TranscriptClient(http: server), minimumGap: .zero)
    await conversation.open()
    let forward = Task { await conversation.sync() }
    await server.waitForHeldRead()
    await conversation.loadEarlier()
    await conversation.open()
    #expect(await server.cursors == ["tail", "after 300"])
    await server.release()
    await forward.value
    #expect(await server.maximumActive == 1)
    #expect(conversation.window?.messages.map(\.text) == ["earlier", "held", "new"])
    #expect(!conversation.loadingEarlier)
    conversation.close()
  }

  @Test(arguments: [false, true])
  func closingDropsALateTailAndIts401(signedOut: Bool) async {
    let server = TranscriptRequests(["tail": signedOut ? FakeServer.authRequired : RecordedTranscript.page([RecordedTranscript.person(1, "old account")], start: 0, total: 1, firstId: 1, lastId: 1)], holding: "tail")
    var ended = false
    let conversation = ConversationStore(chatId: "c", address: address, cookie: "c", client: TranscriptClient(http: server), minimumGap: .zero) { ended = true }
    let opening = Task { await conversation.open() }
    await server.waitForHeldRead()
    conversation.close()
    await server.release()
    await opening.value
    #expect(conversation.window == nil)
    #expect(!ended)
  }

}

@MainActor
@Suite struct SnapshotStopTests {
  @Test func stopUsesTheCurrentDeskSnapshotBeforeTheTranscriptCatchesUp() async throws {
    let address = try BotroomAddress.parse("botroom.example.com")
    let profile = ConnectionProfile(address: address, account: Account(id: "u", name: "BK", email: "bk@example.com"))
    let roster = FakeServer()
    roster.replies["GET /api/v1/state"] = HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"b","name":"Bot"}],"chats":[{"id":"c","botId":"b","busy":true,"lastRunId":"current-root","lastRunStatus":"running"},{"id":"other","botId":"b","archived":true,"busy":true,"lastRunId":"other-desk-root"}],"selected":null,"view":null},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
    let transcripts = ScriptedTranscripts()
    transcripts.tail = [RecordedTranscript.page([RecordedTranscript.person], start: 0, total: 1, firstId: 10526, lastId: 10526)]
    let commands = HeldCommand()
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let room = RoomStore(profile: profile, cookie: "c", client: RosterClient(http: roster), cache: RosterCache(base: base),
                         transcripts: TranscriptClient(http: transcripts), commands: CommandClient(http: commands), storageBase: base) {}
    let composer = room.composer(forBot: "b")
    #expect(composer.activeRunId() == nil)
    await room.read()
    let conversation = try #require(room.conversation(forBot: "b"))
    await conversation.open()
    #expect(composer.activeRunId() == "current-root")
    let stopping = Task { await composer.stop() }
    await commands.waitForRequest()
    #expect(await commands.requests.last?.url?.path == "/api/v1/runs/current-root/stop")
    await commands.release(ScriptedCommands.stopReceipt("cancellation_requested"))
    await stopping.value
    #expect(composer.stopping)
    room.endSession()
  }
}

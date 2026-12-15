import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct OfflineConversationTests {
  @Test func aRelaunchedConversationIsReadableBeforeAndAfterAFailedNetworkRead() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let profile = ConnectionProfile(address: try BotroomAddress.parse("offline.example.com"),
                                    account: Account(id: "offline", name: "Offline", email: "offline@example.com"))
    let cache = RosterCache(base: directory)
    let http = FakeServer()
    http.replies = [
      "GET /api/v1/state": HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"b1","name":"Offline bot"}],"chats":[{"id":"c1","botId":"b1"}],"settings":{"timezone":"Pacific/Kiritimati"}},"meta":{"requestId":"offline"}}"#.utf8)),
      "GET /api/v1/chats/c1/transcript": RecordedTranscript.page([RecordedTranscript.person, RecordedTranscript.reply],
        start: 0, total: 3, firstId: 10526, lastId: 10534, docs: RecordedTranscript.docsWriting),
    ]
    let first = RoomStore(profile: profile, cookie: "fixture", client: RosterClient(http: http), cache: cache,
                          transcripts: TranscriptClient(http: http), storageBase: directory, onSignedOut: {})
    await first.read()
    #expect(first.hasFreshSnapshot)
    let original = try #require(first.conversation(forBot: "b1"))
    await original.open()
    let messages = try #require(original.window?.messages)
    #expect(messages.count == 2)
    await first.stop()

    let relaunched = RoomStore(profile: profile, cookie: "fixture", client: RosterClient(http: OfflineTranscriptHTTP()), cache: cache,
                               transcripts: TranscriptClient(http: OfflineTranscriptHTTP()), storageBase: directory, onSignedOut: {})
    #expect(relaunched.bots.map(\.id) == ["b1"])
    #expect(!relaunched.hasFreshSnapshot)
    #expect(relaunched.timeZone?.identifier == "Pacific/Kiritimati")
    let held = try #require(relaunched.conversation(forBot: "b1"))
    #expect(held.phase == .loaded)
    #expect(held.window?.messages == messages)
    #expect(held.window?.liveText == nil, "An unfinished reply must not become a cached message.")
    await relaunched.read()
    await held.open()
    #expect(relaunched.connection == .offline)
    #expect(held.phase == .loaded)
    #expect(held.window?.messages == messages)
  }
}

private struct OfflineTranscriptHTTP: HTTPClient {
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult { throw .offline }
}

import Foundation
import Testing
@testable import BotroomCore

@MainActor
@Suite struct TwelveMetricsCorrectnessTests {
  private let target = MessageReference(entryId: "entry-1", messageIndex: 0)
  private let profile = ConnectionProfile(address: try! BotroomAddress.parse("botroom.example.com"),
                                          account: Account(id: "u1", name: "BK", email: "bk@example.com"))

  @Test func reactionStateApplyingTogglesSwitchesAndDropsZeroCounts() {
    let initial = MessageReactionState(revision: 2, reactions: [
      MessageReaction(emoji: "❤️", count: 2, mine: false),
      MessageReaction(emoji: "👍", count: 1, mine: true),
    ])

    let switched = initial.applying(emoji: "❤️")
    #expect(switched.reactions == [MessageReaction(emoji: "❤️", count: 3, mine: true)])

    let cleared = switched.applying(emoji: nil)
    #expect(cleared.reactions == [MessageReaction(emoji: "❤️", count: 2, mine: false)])

    let added = cleared.applying(emoji: "🔥")
    #expect(added.reactions == [
      MessageReaction(emoji: "❤️", count: 2, mine: false),
      MessageReaction(emoji: "🔥", count: 1, mine: true),
    ])
  }

  @Test func reactionChooseShowsOptimisticallyAndRollsBackOnServerRejection() async throws {
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: base) }
    let initialRead = HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"messages":[{"target":{"entryId":"entry-1","messageIndex":0},"revision":3,"reactions":[]}]},"meta":{"requestId":"r1","contractVersion":"1"}}"#.utf8))
    let rejected = HTTPResult(status: 400, headers: [:], body: Data(#"{"error":{"code":"invalid","message":"Reactions are closed.","retryable":false,"requestId":"r2"}}"#.utf8))
    let server = NerdServer([initialRead, rejected, initialRead], holdAt: 2)
    let store = MessageInteractionStore(chatId: "chat-1", address: profile.address, cookie: "tok", partition: "p", http: server, storageBase: base)

    await store.read([target])
    #expect(store.messages[target]?.reactions.isEmpty == true)

    let choosing = Task { await store.choose("👍", for: target) }
    await server.waitForHold()
    #expect(store.messages[target]?.reactions == [MessageReaction(emoji: "👍", count: 1, mine: true)])
    #expect(store.busy)

    await server.release()
    await choosing.value
    #expect(store.messages[target]?.reactions.isEmpty == true)
    #expect(store.error == "Reactions are closed.")
    #expect(!store.busy)
  }

  @Test func reactionReadDuringActiveWritePreservesOptimisticState() async throws {
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: base) }
    let emptyRead = HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"messages":[{"target":{"entryId":"entry-1","messageIndex":0},"revision":3,"reactions":[]}]},"meta":{"requestId":"r1","contractVersion":"1"}}"#.utf8))
    let server = GateHTTP(initialRead: emptyRead)
    let store = MessageInteractionStore(chatId: "chat-1", address: profile.address, cookie: "tok", partition: "p", http: server, storageBase: base)

    await store.read([target])
    #expect(store.messages[target]?.reactions.isEmpty == true)

    let write = Task { await store.choose("👍", for: target) }
    await server.waitForReactionPost()
    #expect(store.messages[target]?.reactions == [MessageReaction(emoji: "👍", count: 1, mine: true)])

    await store.read([target])
    #expect(store.messages[target]?.reactions == [MessageReaction(emoji: "👍", count: 1, mine: true)])

    await server.releaseReactionPost(confirmedWith: "👍")
    await write.value
    #expect(store.messages[target]?.reactions == [MessageReaction(emoji: "👍", count: 1, mine: true)])
    #expect(store.messages[target]?.revision == 4)
    #expect(!store.busy)
  }

  @Test func pinShowsOptimisticallyResistsStaleReadAndRollsBackOnConflict() async throws {
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: base) }
    let unpinned = RosterPinTests.state(pinned: false, revision: 3)
    let server = NerdServer([unpinned, RosterPinTests.stale, unpinned, unpinned], holdAt: 2)
    let room = RoomStore(profile: profile, cookie: "tok", client: RosterClient(http: server), cache: RosterCache(base: base), onSignedOut: {})

    await room.read()
    #expect(room.bots.first(where: { $0.id == "b" })?.roster?.pinned == false)

    let pinning = Task { await room.setPin(botId: "b", pinned: true) }
    await server.waitForHold()
    #expect(room.bots.first(where: { $0.id == "b" })?.roster?.pinned == true)

    await room.read()
    #expect(room.bots.first(where: { $0.id == "b" })?.roster?.pinned == true)

    await server.release()
    let outcome = await pinning.value
    #expect(outcome == .failed("Your pins changed. Refresh before trying again."))
    #expect(room.bots.first(where: { $0.id == "b" })?.roster?.pinned == false)
  }
}

private actor GateHTTP: HTTPClient {
  let initialRead: HTTPResult
  private var reactionOpId: String?
  private var reactionPosted = false
  private var postWaiter: CheckedContinuation<Void, Never>?
  private var releaseWaiter: CheckedContinuation<HTTPResult, Never>?

  init(initialRead: HTTPResult) { self.initialRead = initialRead }

  func waitForReactionPost() async {
    if reactionPosted { return }
    await withCheckedContinuation { postWaiter = $0 }
  }

  func releaseReactionPost(confirmedWith emoji: String) {
    let opId = reactionOpId ?? "op"
    let body = #"{"data":{"operationId":"\#(opId)","acceptedRevision":4,"message":{"target":{"entryId":"entry-1","messageIndex":0},"revision":4,"reactions":[{"emoji":"\#(emoji)","count":1,"mine":true}]}},"meta":{"requestId":"r","contractVersion":"1"}}"#
    releaseWaiter?.resume(returning: HTTPResult(status: 200, headers: [:], body: Data(body.utf8)))
    releaseWaiter = nil
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path.hasSuffix("/reactions") == true {
      if let data = request.httpBody, let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        reactionOpId = json["operationId"] as? String
      }
      reactionPosted = true
      postWaiter?.resume()
      postWaiter = nil
      return await withCheckedContinuation { releaseWaiter = $0 }
    }
    return initialRead
  }
}

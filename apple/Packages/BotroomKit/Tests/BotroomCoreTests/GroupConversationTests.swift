import Foundation
import Testing
@testable import BotroomCore

private actor GroupHTTP: HTTPClient {
  private var answers: [Result<HTTPResult, TransportFailure>]
  private(set) var requests: [URLRequest] = []
  private var held: CheckedContinuation<Void, Never>?
  private var observer: CheckedContinuation<Void, Never>?
  var holdNext = false

  init(_ answers: [Result<HTTPResult, TransportFailure>] = []) { self.answers = answers }
  func append(_ result: Result<HTTPResult, TransportFailure>) { answers.append(result) }
  func hold() { holdNext = true }
  func waitUntilHeld() async {
    if held != nil { return }
    await withCheckedContinuation { observer = $0 }
  }
  func release() { held?.resume(); held = nil }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    if holdNext {
      holdNext = false
      await withCheckedContinuation { continuation in
        held = continuation
        observer?.resume()
        observer = nil
      }
    }
    guard !answers.isEmpty else { throw .unreachable }
    return try answers.removeFirst().get()
  }
}

private let groupAddress = try! BotroomAddress.parse("https://botroom.example")
private func envelope(_ data: String, status: Int = 200) -> Result<HTTPResult, TransportFailure> {
  .success(HTTPResult(status: status, headers: [:], body: Data(#"{"data":\#(data),"meta":{"requestId":"groups-test","contractVersion":"1"}}"#.utf8)))
}
private let summaryJSON = #"{"id":"g1","name":"Weekend","archived":false,"persistent":true,"revision":4,"people":[{"key":"account:one","name":"BK","you":true},{"key":"account:two","name":"Naledi","you":false}],"bots":["chef"],"preview":"You: Saturday works","unread":2,"created":1000,"lastActivity":2000,"closing":null,"closeError":null}"#
private func groupSummary(_ json: String = summaryJSON) throws -> GroupSummary {
  try JSONDecoder().decode(GroupSummary.self, from: Data(json.utf8))
}
private func transcript(_ group: String = "g1", items: String = "[]", status: String = "[]") -> Result<HTTPResult, TransportFailure> {
  let rows = (try? JSONSerialization.jsonObject(with: Data(items.utf8))) as? [[String: Any]] ?? []
  let ids = rows.compactMap { $0["id"] as? String }
  let window = String(data: try! JSONSerialization.data(withJSONObject: ["start": 0, "total": ids.count, "firstId": ids.first as Any? ?? NSNull(), "lastId": ids.last as Any? ?? NSNull(), "hasEarlier": false, "hasLater": false]), encoding: .utf8)!
  return envelope(#"{"window":\#(window),"group":{"id":"\#(group)","name":"Weekend","revision":4},"items":\#(items),"status":\#(status),"queued":[],"retry":[],"readThrough":9}"#)
}

@Suite struct GroupClientTests {

  @Test func transcriptKeepsPeopleBotsSystemLinesAndPrivateStatusOwnership() async throws {
    let items = #"[{"kind":"system","id":"m1","at":1000,"body":"BK started this group"},{"kind":"person","id":"m2","at":2000,"body":"Saturday works","author":"account:one","authorName":"BK","you":true,"addressed":["chef"]},{"kind":"bot","id":"b3","at":3000,"body":"I can plan lunch.","botId":"chef","chatId":"backing-1","failed":null,"failure":null}]"#
    let status = #"[{"botId":"chef","chatId":"backing-1","state":"waiting","target":null,"askerName":"Naledi","forYou":false}]"#
    let http = GroupHTTP([transcript(items: items, status: status)])
    let value = try await GroupClient(http: http).transcript(groupAddress, cookie: "c", groupId: "g1")
    #expect(value.items.map(\.kind) == [.system, .person, .bot])
    #expect(value.items[1].you)
    #expect(value.items[1].addressed == ["chef"])
    #expect(value.items[2].chatId == "backing-1")
    #expect(value.readThrough == 9)
    #expect(value.status.first?.forYou == false)
    #expect(value.status.first?.askerName == "Naledi")
  }

  @Test func anotherGroupsResponseAndDuplicateRowsAreRefused() async throws {
    let duplicate = #"[{"kind":"system","id":"m1","at":1,"body":"One"},{"kind":"system","id":"m1","at":2,"body":"Two"}]"#
    for result in [transcript("other"), transcript(items: duplicate)] {
      let client = GroupClient(http: GroupHTTP([result]))
      await #expect(throws: GroupReadFailure.self) {
        try await client.transcript(groupAddress, cookie: "c", groupId: "g1")
      }
    }
  }

  @Test func bareForbiddenDoesNotSignOutAndAReal401Does() async throws {
    let bare = HTTPResult(status: 403, headers: [:], body: Data("Forbidden".utf8))
    let auth = HTTPResult(status: 401, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Sign in."}}"#.utf8))
    let first = GroupClient(http: GroupHTTP([.success(bare)]))
    await #expect(throws: GroupReadFailure.unavailable("Could not read Botroom's response. Try again.")) {
      try await first.list(groupAddress, cookie: "c")
    }
    let second = GroupClient(http: GroupHTTP([.success(auth)]))
    await #expect(throws: GroupReadFailure.signedOut) { try await second.list(groupAddress, cookie: "c") }
  }

  @Test func malformedSuccessfulPostStaysUncertain() async throws {
    let client = GroupClient(http: GroupHTTP([envelope(#"{"id":0,"addressed":[]}"#)]))
    let body = try GroupClient.messageBody(operationId: UUID().uuidString.lowercased(), content: "Hi", addressed: [])
    #expect(await client.post(groupAddress, cookie: "c", groupId: "g1", body: body) == .unknown)
  }
}

@MainActor private final class GroupAccountLifetime { var current = true }

@MainActor
@Suite struct GroupConversationStoreTests {
  private func base() -> URL { FileManager.default.temporaryDirectory.appending(path: "native-groups-\(UUID().uuidString)") }
  private func make(_ http: GroupHTTP, base: URL, current: @escaping @MainActor () -> Bool = { true }) throws -> GroupConversationStore {
    GroupConversationStore(group: try groupSummary(), address: groupAddress, cookie: "c", partition: "one",
      client: GroupClient(http: http), storageBase: base, minimumGap: .zero, isCurrent: current)
  }

  @Test func aLateGoodbyeFromAnEarlierVisitLeavesTheGroupOpen() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = GroupHTTP([])
    let store = try make(http, base: folder)
    let first = UUID(), second = UUID()
    store.begin(first)
    await http.append(transcript())
    await store.open()
    store.begin(second)
    await http.append(transcript())
    await store.open()
    store.leave(first)
    #expect(store.isVisited(by: second))
    let before = await http.requests.count
    await http.append(transcript())
    await store.refresh()
    #expect(await http.requests.count > before, "A group that is still on screen keeps reading.")
    store.leave(second)
    let after = await http.requests.count
    await store.refresh()
    #expect(await http.requests.count == after)
  }

  @Test func aLostResponseSurvivesRestartWithoutReplayAndRetriesTheExactBody() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = GroupHTTP([.failure(.unreachable)])
    let first = try make(http, base: folder)
    first.draft = "Plan lunch"
    await first.send()
    let original = try #require(await http.requests.first?.httpBody)
    #expect(first.pending?.state == .unknown)
    #expect(first.composerSendCount == 1)
    first.invalidate()

    await http.append(transcript())
    let restored = try make(http, base: folder)
    await restored.open()
    #expect(await http.requests.filter { $0.httpMethod == "POST" }.count == 1)
    #expect(restored.draft == "Plan lunch")
    restored.draft = "A different request"
    restored.selectRecipients([])
    #expect(restored.draft == "Plan lunch")
    #expect(restored.addressed == ["chef"])
    await http.append(envelope(#"{"id":12,"addressed":["chef"]}"#, status: 201))
    await http.append(transcript())
    #expect(restored.composerSendCount == 0)
    await restored.sendAgain()
    #expect(restored.composerSendCount == 1)
    let posts = await http.requests.filter { $0.httpMethod == "POST" }
    #expect(posts.count == 2)
    #expect(posts[1].httpBody == original)
    #expect(restored.pending == nil)
    #expect(restored.draft.isEmpty)
    let restarted = try make(http, base: folder)
    #expect(restarted.pending == nil)
    #expect(restarted.draft.isEmpty)
  }

  @Test func anUnconfirmedMessageCanBeEditedOrDroppedAfterARelaunch() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = GroupHTTP([.failure(.unreachable)])
    let first = try make(http, base: folder)
    first.draft = "Plan lunch"
    await first.send()
    first.invalidate()
    let restored = try make(http, base: folder)
    #expect(restored.problem == GroupConversationStore.unconfirmed)
    restored.editPending()
    #expect(restored.pending == nil && restored.problem == nil)
    #expect(restored.draft == "Plan lunch")
    restored.draft = ""
    let relaunched = try make(http, base: folder)
    #expect(relaunched.pending == nil && relaunched.draft.isEmpty && relaunched.problem == nil)
    #expect(await http.requests.count == 1)
  }

  @Test func spokenWordsSendWithoutTouchingTypedTextAndARefusalKeepsBoth() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let refusal = HTTPResult(status: 422, headers: [:], body: Data(#"{"error":{"code":"invalid","message":"That message can’t be sent."}}"#.utf8))
    let http = GroupHTTP([envelope(#"{"id":12,"addressed":["chef"]}"#, status: 201)])
    let store = try make(http, base: folder)
    store.draft = "Half a typed thought"
    #expect(await store.sendSpoken("Book the table for six."))
    let body = String(decoding: try #require(await http.requests.first { $0.httpMethod == "POST" }?.httpBody), as: UTF8.self)
    #expect(body.contains("Book the table for six.") && !body.contains("Half a typed thought"))
    #expect(store.draft == "Half a typed thought" && store.pending == nil)
    #expect(try GroupDraftStore(partition: "one", base: folder).load(groupId: "g1")?.text == "Half a typed thought")
    await http.append(.success(refusal))
    #expect(await store.sendSpoken("And a dessert.") == false)
    #expect(store.pending == nil && store.problem != nil)
    #expect(store.composerSendCount == 0)
    #expect(store.draft == DictationDraft.appended("And a dessert.", to: "Half a typed thought"))
  }

  @Test func aDoubleSendPostsOnceAndCannotEraseNewWords() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = GroupHTTP([envelope(#"{"id":12,"addressed":["chef"]}"#, status: 201)])
    await http.hold()
    let store = try make(http, base: folder)
    store.draft = "Plan lunch"
    let task = Task { await store.send() }
    await http.waitUntilHeld()
    await store.send()
    #expect(store.composerSendCount == 1)
    store.draft = "Changed during POST"
    #expect(store.draft == "Plan lunch")
    #expect(try GroupDraftStore(partition: "one", base: folder).load(groupId: "g1")?.pending?.state == .sent)
    await http.release()
    await task.value
    #expect(await http.requests.count == 1)
    #expect(store.draft.isEmpty)
  }

  @Test func aReadAfterAccountChangeCannotPublishAndAccountsKeepSeparateDrafts() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let lifetime = GroupAccountLifetime()
    let http = GroupHTTP([transcript()])
    await http.hold()
    let store = try make(http, base: folder, current: { lifetime.current })
    store.draft = "Only account one"
    let read = Task { await store.open() }
    await http.waitUntilHeld()
    lifetime.current = false
    await http.release()
    await read.value
    #expect(store.conversation == nil)
    #expect(try GroupDraftStore(partition: "two", base: folder).load(groupId: "g1") == nil)
    #expect(try GroupDraftStore(partition: "one", base: folder).load(groupId: "g1")?.text == "Only account one")
  }

  @Test func membershipAndArchiveChangesCannotBroadenRecipientsOrReleaseASend() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = GroupHTTP()
    let store = try make(http, base: folder)
    store.draft = "Hello"
    store.selectRecipients(["outside", "chef", "chef"])
    #expect(store.addressed == ["chef"])
    let archived = summaryJSON.replacingOccurrences(of: #""archived":false"#, with: #""archived":true"#)
    store.update(try groupSummary(archived))
    await store.send()
    #expect(store.composerSendCount == 0)
    #expect(await http.requests.isEmpty)
  }

  @Test func aCorruptSavedOperationIsKeptAndCannotBeReplacedByANewPost() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let storage = GroupDraftStore(partition: "one", base: folder)
    try storage.save(GroupDraft(groupId: "g1", text: "Saved words"))
    let file = folder.appending(path: "one/groups/6731.json")
    try Data("corrupt".utf8).write(to: file)
    let http = GroupHTTP()
    let store = try make(http, base: folder)
    store.draft = "New words"
    await store.send()
    #expect(store.storageFailed)
    #expect(store.composerSendCount == 0)
    #expect(try Data(contentsOf: file) == Data("corrupt".utf8))
    #expect(await http.requests.isEmpty)
  }
  @Test func groupReplyCancelAndRelaunchKeepTheWordsAndLostSendKeepsOnlyTheTargetInItsBody() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = GroupHTTP([.failure(.unreachable)])
    let first = try make(http, base: folder)
    let item = GroupConversationItem(id: "backing:entry:0", kind: .bot, at: 1000, body: "A source only the quote should contain.",
      author: nil, authorName: nil, you: false, addressed: [], botId: "chef", chatId: "backing", failed: nil, failure: nil)
    first.draft = "My own words"
    first.reply(to: item, authorName: "Chef")
    #expect(try make(http, base: folder).replyTo?.authorName == "Chef")
    first.cancelReply()
    #expect(first.draft == "My own words")
    #expect(first.replyTo == nil)
    first.reply(to: item, authorName: "Chef")
    await first.send()
    let original = try #require(await http.requests.first?.httpBody)
    let body = try #require(JSONSerialization.jsonObject(with: original) as? [String: Any])
    #expect(body["content"] as? String == "My own words")
    #expect((body["replyTo"] as? [String: Any])?["entryId"] as? String == item.id)
    #expect(!String(decoding: original, as: UTF8.self).contains(item.body))
    let restored = try make(http, base: folder)
    #expect(restored.pending?.body == original)
    #expect(restored.replyTo == first.replyTo)
    restored.cancelReply()
    #expect(restored.replyTo == first.replyTo)
    #expect(await http.requests.count == 1)
    await http.append(envelope(#"{"id":12,"addressed":["chef"]}"#, status: 202))
    await restored.sendAgain()
    #expect(await http.requests.last?.httpBody == original)
    #expect(restored.replyTo == nil && restored.draft.isEmpty && restored.pending == nil)
  }

  @Test func groupDraftReportsOverLimitAboveFourThousandUTF16CodeUnits() async throws {
    let folder = base()
    defer { try? FileManager.default.removeItem(at: folder) }
    let store = try make(GroupHTTP(), base: folder)
    store.draft = String(repeating: "a", count: 4000)
    #expect(!store.isOverLimit && store.canSend)
    store.draft = String(repeating: "a", count: 4001)
    #expect(store.isOverLimit && !store.canSend)
  }

}

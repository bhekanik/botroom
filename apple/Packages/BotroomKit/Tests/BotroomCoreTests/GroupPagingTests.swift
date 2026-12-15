import Foundation
import Testing
@testable import BotroomCore

private func groupPage(_ ids: [String], start: Int, total: Int, unknown: Set<String> = [], body: String = "Message") -> GroupConversation {
  let items = ids.filter { !unknown.contains($0) }.map { id in
    GroupConversationItem(id: id, kind: .person, at: 1000, body: body, author: "account:one", authorName: "BK",
                          you: true, addressed: [], botId: nil, chatId: nil, failed: nil, failure: nil)
  }
  return GroupConversation(group: .init(id: "g1", name: "Weekend", revision: 1), entryIds: ids, items: items,
    window: .init(start: start, total: total, firstId: ids.first, lastId: ids.last,
                  hasEarlier: start > 0, hasLater: start + ids.count < total),
    status: [], queued: [], retry: [], readThrough: 0, unknownKinds: unknown.isEmpty ? [] : ["future"])
}

@Suite struct GroupTranscriptWindowTests {

  @Test func gapsChangedOverlapShiftedPositionsAndDuplicateIdentityRequireRecovery() throws {
    let held = try #require(GroupTranscriptWindow(groupPage(["m4", "m5"], start: 3, total: 5)))
    let bad: [(GroupConversation, GroupTranscriptCursor)] = [
      (groupPage(["m9"], start: 8, total: 9), .tail),
      (groupPage(["changed", "m5"], start: 3, total: 5), .tail),
      (groupPage(["m2", "m3"], start: 2, total: 6), .before("m4")),
      (groupPage(["m4"], start: 5, total: 6), .after("m5")),
      (groupPage(["m5"], start: 4, total: 4), .tail),
    ]
    for (page, cursor) in bad {
      guard case .rewritten = held.merge(page, cursor: cursor) else { Issue.record("A changed reading unit must not silently move the held rows."); continue }
    }
  }
}

private actor GroupPageHTTP: HTTPClient {
  private var answers: [HTTPResult]
  private var gate: CheckedContinuation<Void, Never>?
  private var started: CheckedContinuation<Void, Never>?
  private var holding = false
  private var active = 0
  private(set) var maximumActive = 0
  private(set) var requests: [URLRequest] = []
  private(set) var starts: [ContinuousClock.Instant] = []

  init(_ pages: [GroupConversation]) throws { answers = try pages.map(Self.response) }
  private static func response(_ page: GroupConversation) throws -> HTTPResult {
    var data = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(page)) as? [String: Any])
    let unknown = Set(page.entryIds).subtracting(page.items.map(\.id))
    let known = Dictionary(uniqueKeysWithValues: (data["items"] as? [[String: Any]] ?? []).map { ($0["id"] as! String, $0) })
    data["items"] = page.entryIds.map { unknown.contains($0) ? ["id": $0, "kind": "future"] : known[$0]! }
    return HTTPResult(status: 200, headers: [:], body: try JSONSerialization.data(withJSONObject:
      ["data": data, "meta": ["requestId": "group-paging", "contractVersion": "1"]]))
  }
  func append(_ page: GroupConversation) throws { answers.append(try Self.response(page)) }
  func appendStale() { answers.append(HTTPResult(status: 409, headers: [:], body: Data(#"{"error":{"code":"stale_cursor","message":"Reload."}}"#.utf8))) }
  func hold() { holding = true }
  func waitUntilHeld() async { if gate != nil { return }; await withCheckedContinuation { started = $0 } }
  func release() { gate?.resume(); gate = nil }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request); starts.append(.now)
    active += 1; maximumActive = max(maximumActive, active)
    defer { active -= 1 }
    if holding {
      holding = false
      await withCheckedContinuation { gate = $0; started?.resume(); started = nil }
    }
    guard !answers.isEmpty else { throw .unreachable }
    return answers.removeFirst()
  }
}

@MainActor
@Suite struct GroupPagingStoreTests {
  private let address = try! BotroomAddress.parse("https://botroom.example")
  private func store(_ http: GroupPageHTTP, folder: URL, gap: Duration = .zero) -> GroupConversationStore {
    let group = GroupSummary(id: "g1", name: "Weekend", archived: false, persistent: true, revision: 1,
      people: [], bots: [], preview: "", unread: 0, created: 1, lastActivity: 1, closing: nil, closeError: nil)
    return GroupConversationStore(group: group, address: address, cookie: "c", partition: "one",
      client: GroupClient(http: http), storageBase: folder, minimumGap: gap)
  }

  @Test func manyArrivalsFillTheGapWithoutDroppingOlderHeldMessages() async throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: "group-pages-\(UUID())")
    defer { try? FileManager.default.removeItem(at: folder) }
    func ids(_ range: ClosedRange<Int>) -> [String] { range.map { "m\($0)" } }
    let tail = groupPage(ids(351...450), start: 350, total: 450)
    let http = try GroupPageHTTP([groupPage(ids(101...200), start: 100, total: 200), tail,
      groupPage(ids(201...300), start: 200, total: 450), groupPage(ids(301...400), start: 300, total: 450),
      groupPage(ids(401...450), start: 400, total: 450), tail])
    let store = store(http, folder: folder)
    await store.open()
    store.readingAnchor = "m120"; store.readingAnchorOffset = -83
    await store.refresh()
    #expect(store.conversation?.entryIds == ids(101...450))
    #expect(store.readingAnchor == "m120" && store.readingAnchorOffset == -83)
    #expect(await http.requests.count == 6)
  }

  @Test func staleCursorRelandsTheReadingMessageAndSignedOffset() async throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: "group-pages-\(UUID())")
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = try GroupPageHTTP([groupPage(["m3", "m4"], start: 2, total: 4)])
    let store = store(http, folder: folder)
    await store.open()
    store.readingAnchor = "m3"; store.readingAnchorOffset = -45
    await http.appendStale()
    try await http.append(groupPage(["m2", "m3", "m4"], start: 2, total: 5))
    await store.loadEarlier()
    #expect(store.conversation?.entryIds == ["m2", "m3", "m4"])
    #expect(store.readingAnchor == "m3" && store.readingAnchorOffset == -45)
    #expect(await http.requests.last?.url?.query?.contains("entry=m3") == true)
  }

}

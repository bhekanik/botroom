import Foundation
import Testing
@testable import BotroomCore

final class SearchServer: HTTPClient, @unchecked Sendable {
  var replies: [String: Result<HTTPResult, TransportFailure>] = [:]
  var held: Set<String> = []
  private(set) var asked: [URLComponents] = []
  private(set) var events: [[String: String]] = []
  private var waiting: [String: [CheckedContinuation<Void, Never>]] = [:]
  private let lock = NSLock()

  var queries: [String] { lock.withLock { asked.compactMap { Self.value("q", $0) } } }
  var sentEvents: [[String: String]] { lock.withLock { events } }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let parts = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!
    switch parts.path {
    case "/api/v1/search/events":
      let body = try? JSONDecoder().decode([String: String].self, from: request.httpBody ?? Data())
      lock.withLock { events.append(body ?? [:]) }
      return Self.ok(#"{"recorded":true}"#)
    case "/api/v1/workspace":
      return Self.ok(#"{"people":[{"key":"u1","name":"Alex","you":true},{"key":"u2","name":"Naledi","you":false}]}"#)
    case "/api/v1/bots/b1/library":
      return Self.ok(#"{"artifacts":[{"id":"a1","name":"Lease.pdf","bytes":1}]}"#)
    default: break
    }
    let query = Self.value("q", parts) ?? ""
    lock.withLock { asked.append(parts) }
    if held.contains(query) {
      await withCheckedContinuation { resume in lock.withLock { waiting[query, default: []].append(resume) } }
    }
    switch replies[query] {
    case .success(let result): return result
    case .failure(let failure): throw failure
    case nil: return Self.found([])
    }
  }

  func release(_ query: String) {
    let resumes = lock.withLock { waiting.removeValue(forKey: query) ?? [] }
    resumes.forEach { $0.resume() }
  }

  static func value(_ name: String, _ parts: URLComponents) -> String? { parts.queryItems?.first { $0.name == name }?.value }

  static func ok(_ data: String) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":\#(data),"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
  }

  static func refused(_ status: Int, _ code: String) -> HTTPResult {
    HTTPResult(status: status, headers: [:], body: Data(#"{"error":{"code":"\#(code)","message":"x"}}"#.utf8))
  }

  static func found(_ citations: [String], kind: String = "message") -> HTTPResult {
    let rows = citations.map {
      #"{"kind":"\#(kind)","botId":"b1","botName":"PA","chatId":"c1","date":"2026-11-24T10:00:00.000Z","role":null,"snippet":"About \#($0)","citation":"journal:\#($0)","anchor":"entry-\#($0)","compactionId":null}"#
    }
    return ok(#"{"query":"x","results":[\#(rows.joined(separator: ","))]}"#)
  }
}

@MainActor @Suite struct SearchStoreTests {
  let server = SearchServer()
  let address = try! BotroomAddress.parse("botroom.example.com")

  func store(current: @escaping @MainActor () -> Bool = { true }, signedOut: @escaping @MainActor () -> Void = {}) -> SearchStore {
    let store = SearchStore(address: address, cookie: "tok", http: server, delay: .zero, rebuildWait: .milliseconds(20),
                            now: { Date(timeIntervalSince1970: 1_796_083_200) }, isCurrent: current, onSignedOut: signedOut)
    store.open()
    return store
  }

  func wait(_ condition: @MainActor () -> Bool) async throws {
    for _ in 0..<300 where !condition() { try await Task.sleep(for: .milliseconds(10)) }
    #expect(condition())
  }

  @Test func aLateAnswerNeverReplacesTheNewerSearch() async throws {
    server.held = ["council"]
    server.replies = ["council": .success(SearchServer.found(["old"])), "council tax": .success(SearchServer.found(["new"]))]
    let search = store()
    search.query = "council"
    try await wait { server.queries == ["council"] }
    search.query = "council tax"
    try await wait { search.phase == .loaded }
    server.release("council")
    try await Task.sleep(for: .milliseconds(60))
    #expect(search.results.map(\.citation) == ["journal:new"])
  }

  @Test func anAnswerAfterClosingIsDropped() async throws {
    server.held = ["tax"]
    server.replies = ["tax": .success(SearchServer.found(["m1"]))]
    let search = store()
    search.query = "tax"
    try await wait { server.queries == ["tax"] }
    search.close()
    server.release("tax")
    try await Task.sleep(for: .milliseconds(60))
    #expect(search.results.isEmpty && search.phase == .idle && search.query.isEmpty)
  }

  @Test func serverOrderIsKeptAndRepeatedCitationsAreDropped() async throws {
    server.replies = ["tax": .success(SearchServer.found(["c", "a", "a", "b"]))]
    let search = store()
    search.query = "tax"
    try await wait { search.phase == .loaded }
    #expect(search.results.map(\.citation) == ["journal:c", "journal:a", "journal:b"])
  }

  @Test func offlineThenRetryFindsIt() async throws {
    server.replies = ["tax": .failure(.offline)]
    let search = store()
    search.query = "tax"
    try await wait { search.phase == .offline }
    #expect(search.results.isEmpty)
    server.replies = ["tax": .success(SearchServer.found(["m1"]))]
    search.retry()
    try await wait { search.phase == .loaded && search.results.count == 1 }
  }

  @Test func aRebuildingIndexIsAskedAgain() async throws {
    server.replies = ["tax": .success(SearchServer.refused(503, "unavailable"))]
    let search = store()
    search.query = "tax"
    try await wait { search.phase == .rebuilding }
    server.replies = ["tax": .success(SearchServer.found(["m1"]))]
    try await wait { search.phase == .loaded }
  }

  @Test func anExpiredSignInEndsItOnceAndClearsWhatWasFound() async throws {
    server.replies = ["tax": .success(SearchServer.found(["m1"])), "rent": .success(SearchServer.refused(401, "auth_required"))]
    var ended = 0
    let search = store { ended += 1 }
    search.query = "tax"
    try await wait { search.phase == .loaded }
    search.query = "rent"
    try await wait { ended == 1 }
    #expect(search.results.isEmpty && search.query.isEmpty && search.people.isEmpty)
  }

  @Test func signingOutDropsTheAnswerInFlight() async throws {
    server.held = ["tax"]
    server.replies = ["tax": .success(SearchServer.refused(401, "auth_required"))]
    var ended = 0
    let search = store { ended += 1 }
    search.query = "tax"
    try await wait { server.queries == ["tax"] }
    search.endSession()
    server.release("tax")
    try await Task.sleep(for: .milliseconds(60))
    #expect(ended == 0 && search.results.isEmpty)
  }

  func store(signedOut: @escaping @MainActor () -> Void) -> SearchStore { store(current: { true }, signedOut: signedOut) }

  @Test func eachOpeningIsOneSessionAndTheResultCarriesItsKind() async throws {
    server.replies = ["tax": .success(SearchServer.found(["m1"], kind: "decision"))]
    let search = store()
    search.query = "t"
    search.query = "tax"
    search.query = "tax "
    try await wait { search.phase == .loaded }
    search.recordOpened(search.results[0])
    try await wait { server.sentEvents.count == 2 }
    let events = Set(server.sentEvents.map { $0["event"] ?? "" })
    #expect(events == ["opened", "result_opened"])
    #expect(Set(server.sentEvents.compactMap { $0["session"] }).count == 1)
    #expect(server.sentEvents.first { $0["event"] == "result_opened" }?["kind"] == "decision")
    #expect(server.sentEvents.allSatisfy { Set($0.keys).isSubset(of: ["session", "event", "kind"]) })
    search.open()
    search.query = "tax"
    try await wait { server.sentEvents.count == 3 }
    #expect(Set(server.sentEvents.compactMap { $0["session"] }).count == 2)
  }

  @Test func filtersReachTheServerAndTheBotClearsItsArtifact() async throws {
    let search = store()
    try await wait { search.people.count == 2 }
    search.query = "lease + rent"
    search.filters.bot = "b1"
    try await wait { search.artifacts.map(\.name) == ["Lease.pdf"] }
    search.filters.artifact = "a1"
    search.filters.kinds = [.memory, .message]
    search.filters.person = "u2"
    search.filters.when = .week
    try await wait { server.asked.contains { SearchServer.value("person", $0) == "u2" && SearchServer.value("from", $0) != nil } }
    let last = try #require(server.asked.last)
    #expect(SearchServer.value("q", last) == "lease + rent")
    #expect(last.percentEncodedQuery?.contains("lease%20%2B%20rent") == true)
    #expect(SearchServer.value("kinds", last) == "message,knowledge,proposal")
    #expect(SearchServer.value("bot", last) == "b1")
    #expect(SearchServer.value("artifact", last) == "a1")
    #expect(SearchServer.value("from", last) == "2026-11-24")
    #expect(SearchServer.value("limit", last) == "20")
    search.filters.bot = nil
    #expect(search.filters.artifact == nil)
  }

  @Test func oneLetterAsksNothing() async throws {
    let search = store()
    search.query = "a and or"
    try await Task.sleep(for: .milliseconds(40))
    #expect(server.queries.isEmpty && server.sentEvents.isEmpty && search.phase == .idle)
  }
}

@Suite struct SearchWordTests {
  @Test func wordsFollowTheWebsRules() {
    #expect(SearchTerms(#"Council "tax bill" AND x rent"#).words == ["tax bill", "council", "rent"])
    #expect(SearchTerms("the cv-2026").words == ["the", "cv", "2026"])
  }

  @Test func theBestSentenceIsShownWithItsMatches() {
    let terms = SearchTerms("cv deadline")
    let sentence = terms.sentence(in: "# Notes\n\nFirst thing. Your **CV** has a deadline on Friday, so send it before the weekend starts and the office closes. Later.")
    #expect(sentence.hasPrefix("Your CV has a deadline on Friday"))
    #expect(SearchTerms("cv").sentence(in: "CV-Berlin-2026.pdf") == "CV-Berlin-2026.pdf")
    #expect(SearchTerms("cv").sentence(in: "Send the CV to jobs@studio.example. approved").hasPrefix("Send the CV to jobs@studio.example."))
    #expect(terms.parts(of: "Your CV, deadline").filter(\.match).map(\.text) == ["CV", "deadline"])
    #expect(terms.parts(of: "Your CV, deadline").map(\.text).joined() == "Your CV, deadline")
    #expect(SearchTerms("a").parts(of: "plain") == [.init(text: "plain", match: false)])
  }
}

@Suite struct SearchTargetTests {
  let address = try! BotroomAddress.parse("botroom.example.com")

  func result(_ kind: String, bot: String? = "b1", chat: String? = "c1", anchor: String? = "entry-reply-1") -> SearchResult {
    SearchResult(kind: SearchKind(kind), botId: bot, botName: "PA", chatId: chat, date: nil, snippet: "x", citation: "c", anchor: anchor)
  }

  func target(_ result: SearchResult) -> SearchTarget? { result.target(address: address, bots: ["b1"], chatIds: ["b1": "c1"]) }

  @Test(arguments: ["message", "decision", "result"])
  func conversationKindsOpenAtTheirEntry(kind: String) {
    #expect(target(result(kind)) == .conversation(botId: "b1", at: .journal("reply-1")))
  }

  @Test func workOpensItsTab() {
    #expect(target(result("work_item", anchor: nil)) == .panel(botId: "b1", "work"))
    #expect(target(result("work_item", chat: nil, anchor: nil)) == .panel(botId: "b1", "work"))
    #expect(target(result("work_item", bot: "gone", anchor: nil)) == .web(URL(string: "https://botroom.example.com/b/gone/c/c1?panel=work")!))
  }

  @Test func aConversationTheAppDoesNotHoldOpensOnTheWeb() {
    #expect(target(result("message", chat: "older")) == .web(URL(string: "https://botroom.example.com/b/b1/c/older?at=entry-reply-1")!))
    #expect(target(result("later_kind")) == .web(URL(string: "https://botroom.example.com/b/b1/c/c1?at=entry-reply-1")!))
    #expect(target(result("message", bot: nil)) == nil)
  }

  @Test func groupingKeepsTheServersOrderInsideEachGroup() {
    let rows = [result("message"), result("knowledge", bot: "b2"), result("proposal", bot: "b2"), result("message", bot: "b2")]
    #expect(SearchGroup.arrange(rows, by: .best, zone: .gmt).map(\.results.count) == [4])
    #expect(SearchGroup.arrange(rows, by: .bot, zone: .gmt).map(\.id) == ["b1", "b2"])
    #expect(SearchGroup.arrange(rows, by: .kind, zone: .gmt).map(\.label) == ["Messages", "Memory"])
    #expect(SearchKind("later_kind").label == "Later Kind")
  }

  @Test func needsYouAnchorsReadAsPlaces() {
    #expect(ConversationAnchor(card: "policy-p1") == .card("policy-p1"))
    #expect(ConversationAnchor(card: "received-41") == .received(41))
    #expect(ConversationAnchor(card: "received-x") == nil)
    #expect(ConversationAnchor(card: "work-status") == .latest)
    #expect(ConversationAnchor(search: "entry-decision-policy-p1")?.settledCard == "policy-p1")
    #expect(ConversationAnchor(search: "entry-decision-native-a1")?.settledCard == "approval-a1")
    #expect(ConversationAnchor(search: "other") == nil)
  }
}

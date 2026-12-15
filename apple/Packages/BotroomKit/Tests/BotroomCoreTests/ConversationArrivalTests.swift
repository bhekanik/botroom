import Foundation
import Testing
@testable import BotroomCore

private final class LongConversation: HTTPClient, @unchecked Sendable {
  var failing: Set<String> = []
  var workspaceFailure: HTTPResult?
  var cards: [[String: Any]] = []
  var extra: [String: Any] = [:]
  private(set) var asked: [String] = []
  private let lock = NSLock()
  private let page = 10
  static let total = 60
  static let start = 1_700_000_000_000.0

  static func time(_ id: Int) -> Double { start + Double(id) * 60_000 }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let parts = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!
    #expect(request.httpMethod == "GET")
    if parts.path == "/api/v1/workspace" {
      if let workspaceFailure { return workspaceFailure }
      return HTTPResult(status: 200, headers: [:], body: CardFixtures.workspace(policy: cards, extra: extra))
    }
    guard let cursor = parts.queryItems?.first(where: { ["before", "after", "entry", "journal"].contains($0.name) }) else {
      return read("tail", from: Self.total - page + 1, to: Self.total)
    }
    let id = Int(cursor.value?.split(separator: "-").last ?? "") ?? 0
    switch cursor.name {
    case "before": return read("before \(id)", from: max(1, id - page), to: id - 1)
    case "after": return read("after \(id)", from: id + 1, to: min(Self.total, id + page))
    case "journal":
      #expect(parts.queryItems?.contains { $0.name == "limit" } == false)
      guard id >= 1, id <= Self.total else {
        record("journal \(id)")
        return HTTPResult(status: 404, headers: [:], body: Data(#"{"error":{"code":"not_found","message":"x"}}"#.utf8))
      }
      return read("journal \(id)", from: max(1, id - 2), to: min(Self.total, id + page))
    default: return read("entry \(id)", from: max(1, id - 2), to: min(Self.total, id + page))
    }
  }

  private func record(_ name: String) { lock.withLock { asked.append(name) } }

  private func read(_ name: String, from: Int, to: Int) -> HTTPResult {
    record(name)
    if failing.contains(name) { return ScriptedTranscripts.missing }
    let entries = (from <= to ? Array(from...to) : []).map { id in
      #"{"id":\#(id),"kind":"pi.assistant","journalEntryId":"reply-\#(id)","model":[{"role":"assistant","content":"Reply \#(id)","timestamp":\#(Self.time(id)),"messageTarget":{"entryId":"\#(id)","messageIndex":0}}]}"#
    }
    return RecordedTranscript.page(entries, start: from - 1, total: Self.total, firstId: entries.isEmpty ? nil : from,
                                   lastId: entries.isEmpty ? nil : to, hasEarlier: from > 1, hasLater: to < Self.total)
  }
}

@MainActor @Suite struct ConversationArrivalTests {
  private let server = LongConversation()
  let address = CardFixtures.address

  private func conversation(cache: TranscriptCache? = nil, revealNoticeLifetime: Duration = .seconds(4)) -> ConversationStore {
    ConversationStore(chatId: "c1", address: address, cookie: "tok", client: TranscriptClient(http: server), minimumGap: .zero, revealNoticeLifetime: revealNoticeLifetime, cache: cache)
  }

  private func cards(_ rows: [[String: Any]]) -> DecisionCardStore {
    server.cards = rows
    return DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok", notifications: NotificationsClient(http: server))
  }

  private func wait(_ condition: @MainActor () -> Bool) async throws {
    for _ in 0..<300 where !condition() { try await Task.sleep(for: .milliseconds(10)) }
    #expect(condition())
  }

  @Test func aResultAboveTheWindowLandsOnItsMessageAndFillsToTheNewest() async throws {
    let conversation = conversation()
    conversation.expect(.journal("reply-12"))
    await conversation.open()
    let row = try #require(conversation.revealedMessage)
    #expect(conversation.window?.messages.first { $0.id == row }?.text == "Reply 12")
    #expect(conversation.pulsedRow == row)
    #expect(conversation.landsOnTarget)
    #expect(server.asked.first == "journal 12")
    #expect(!server.asked.contains("tail"))
    #expect(conversation.window?.messages.map(\.text) == (10...60).map { "Reply \($0)" })
    #expect(conversation.window?.hasLater == false)
  }

  @Test func aLateGoodbyeFromAnEarlierVisitLeavesTheConversationOpen() async throws {
    let conversation = conversation()
    let first = UUID(), second = UUID()
    conversation.begin(first)
    await conversation.open()
    conversation.begin(second)
    await conversation.open()
    #expect(!conversation.leave(first, readingAnchor: "5/0", offset: 12))
    #expect(conversation.isFollowing && conversation.readingAnchor == nil)
    #expect(conversation.leave(second, readingAnchor: "58/0", offset: 3))
    #expect(!conversation.isFollowing && conversation.readingAnchor == "58/0" && conversation.readingAnchorOffset == 3)
  }

  @Test func unreadLandingNeverSavesAReadingAnchorUnlessUserReachesLatestFirst() async throws {
    let conversation = conversation()
    let first = UUID()
    conversation.begin(first)
    await conversation.open()
    await conversation.revealUnread(MessageReference(entryId: "12", messageIndex: 0))
    #expect(conversation.landedOnUnread)
    #expect(conversation.leave(first, readingAnchor: "12/0", offset: 4))
    #expect(conversation.readingAnchor == nil && conversation.readingAnchorOffset == 0)

    let second = UUID()
    conversation.begin(second)
    await conversation.open()
    await conversation.revealUnread(MessageReference(entryId: "12", messageIndex: 0))
    conversation.clearUnreadLanding()
    #expect(conversation.leave(second, readingAnchor: "40/0", offset: 8))
    #expect(conversation.readingAnchor == "40/0" && conversation.readingAnchorOffset == 8)
  }

  @Test func anOpenConversationMovesToTheResult() async throws {
    let conversation = conversation()
    await conversation.open()
    conversation.expect(.journal("reply-12"))
    try await wait { conversation.revealedMessage == "12/0" }
    try await wait { conversation.window?.messages.last?.text == "Reply 60" }
  }

  @Test func aResultInTheWindowLandsWithoutAnotherRead() async throws {
    let conversation = conversation()
    await conversation.open()
    let before = server.asked.count
    conversation.expect(.journal("reply-55"))
    try await wait { conversation.revealedMessage == "55/0" }
    #expect(server.asked.filter { $0.hasPrefix("journal") }.isEmpty)
    #expect(server.asked.count <= before + 1)
  }

  @Test func anEntryThatIsGoneSaysSoAndOpensTheNewestEnd() async throws {
    let conversation = conversation()
    conversation.expect(.journal("reply-999"))
    await conversation.open()
    #expect(conversation.revealError == "That entry is no longer in this conversation.")
    #expect(conversation.revealedMessage == nil && !conversation.landsOnTarget)
    #expect(conversation.window?.messages.last?.text == "Reply 60")
  }

  @Test func aFailedReadSaysToTryAgainAndKeepsTheHeldWindow() async throws {
    let conversation = conversation()
    await conversation.open()
    server.failing = ["journal 12"]
    conversation.expect(.journal("reply-12"))
    try await wait { conversation.revealError != nil }
    #expect(conversation.revealError == "Could not open that message. Try again.")
    #expect(conversation.window?.messages.last?.text == "Reply 60")
  }

  @Test func leavingForgetsTheLandingSoComingBackKeepsTheReadingPlace() async throws {
    let conversation = conversation()
    conversation.expect(.journal("reply-12"))
    await conversation.open()
    conversation.finishPulse(conversation.pulseRevision)
    #expect(conversation.pulsedRow == nil)
    conversation.close()
    #expect(conversation.revealedMessage == nil && !conversation.landsOnTarget)
    let revision = conversation.revealRevision
    await conversation.open()
    #expect(conversation.revealRevision == revision)
  }

  @Test func anArrivalForAClosedConversationWaitsForItToOpen() async throws {
    let conversation = conversation()
    await conversation.open()
    conversation.close()
    conversation.expect(.journal("reply-12"))
    conversation.close()
    #expect(conversation.revealedMessage == nil)
    await conversation.open()
    #expect(conversation.revealedMessage == "12/0")
  }

  @Test func aWaitingCardAboveTheWindowLoadsBackToItsTime() async throws {
    let conversation = conversation()
    let cards = cards([CardFixtures.send(created: LongConversation.time(23) + 1)])
    conversation.expect(.card("policy-p1"), cards: cards)
    await conversation.open()
    #expect(conversation.revealedMessage == "card-policy-p1")
    #expect(conversation.pulsedRow == "card-policy-p1")
    let first = try #require(conversation.window?.messages.first?.date)
    #expect(first.timeIntervalSince1970 * 1000 <= LongConversation.time(23) + 1)
    let rows = TranscriptRow.rows(conversation.window?.messages ?? [], calendar: .current, cards: cards.slots(bot: "PA", zone: .gmt, notBefore: first))
    let index = try #require(rows.firstIndex { $0.id == "card-policy-p1" })
    #expect(rows[index - 1].id == "23/0" && rows[index + 1].id == "24/0")
  }

  @Test func aCardThatIsNotTheLiveOneOpensTheLiveOne() async throws {
    let conversation = conversation()
    let cards = cards([CardFixtures.send(created: LongConversation.time(56)), CardFixtures.shell(created: LongConversation.time(58))])
    conversation.expect(.card("policy-p2"), cards: cards)
    await conversation.open()
    let live = try #require(cards.pending.first)
    #expect(conversation.revealedMessage == "card-\(live.id)")
  }

  @Test func aCardStillLandsWhenOlderMessagesCannotLoad() async throws {
    server.failing = ["before 51"]
    let conversation = conversation()
    conversation.expect(.card("policy-p1"), cards: cards([CardFixtures.send(created: LongConversation.time(23))]))
    await conversation.open()
    #expect(conversation.revealedMessage == "card-policy-p1")
    #expect(server.asked.filter { $0 == "before 51" }.count == 1)
  }

  @Test func aCardThatIsGoneOpensTheNewestEnd() async throws {
    let conversation = conversation()
    conversation.readingAnchor = "40/0"
    conversation.expect(.card("policy-gone"), cards: cards([]))
    await conversation.open()
    #expect(conversation.revealedMessage == nil && conversation.readingAnchor == nil && !conversation.landsOnTarget)
    #expect(conversation.window?.messages.last?.text == "Reply 60")
  }

  @Test func aCardThatIsSettledSaysItWasHandled() async throws {
    let conversation = conversation()
    conversation.expect(.card("policy-p1"), cards: cards([]))
    await conversation.open()
    #expect(conversation.revealError == "That item was already handled.")
    #expect(conversation.isInformationalRevealNotice)
  }

  @Test func aHandledNoticeAutoDismissesWhileStillWaitingStaysVisible() async throws {
    let settled = conversation(revealNoticeLifetime: .milliseconds(40))
    settled.expect(.card("policy-p1"), cards: cards([]))
    await settled.open()
    #expect(settled.revealError == ConversationStore.alreadyHandled)
    #expect(settled.isInformationalRevealNotice)
    try await wait { settled.revealError == nil }

    server.extra = ["attention": ["items": [["chatId": "c1", "kind": "input", "target": "constraint-r1"]]]]
    let waiting = conversation(revealNoticeLifetime: .milliseconds(40))
    waiting.expect(.card("constraint-r1"), cards: cards([]))
    await waiting.open()
    #expect(waiting.revealError == ConversationStore.stillWaiting)
    #expect(!waiting.isInformationalRevealNotice)
    try await Task.sleep(for: .milliseconds(80))
    #expect(waiting.revealError == ConversationStore.stillWaiting)
  }

  @Test func aCardThatIsStillOpenButCannotBeShownNeverSaysItWasHandled() async throws {
    let conversation = conversation()
    server.extra = ["attention": ["items": [["chatId": "c1", "kind": "input", "target": "constraint-r1"]]]]
    conversation.expect(.card("constraint-r1"), cards: cards([]))
    await conversation.open()
    #expect(conversation.revealError == ConversationStore.stillWaiting)
    #expect(conversation.canOpenRequests)
    #expect(conversation.revealError?.contains("already handled") == false)
    conversation.clearRevealError()
    #expect(conversation.revealError == nil && !conversation.canOpenRequests)
  }

  private func twoWaitingRules(missingOlder: Bool) {
    let rules: [[String: Any]] = [
      ["id": "later", "text": "Keep Fridays free.", "kind": "context", "status": "pending", "created": LongConversation.time(58)],
      ["id": "older", "text": "Ask before booking.", "kind": "always", "status": "pending", "created": LongConversation.time(23) + 1],
    ]
    server.extra = ["constraintProposals": missingOlder ? [rules[0]] : rules,
                    "attention": ["items": [["target": "constraint-older"], ["target": "constraint-later"]]]]
  }

  @Test func twoWaitingRulesPageBackToTheFirstActionableCard() async throws {
    twoWaitingRules(missingOlder: false)
    let conversation = conversation()
    let cards = cards([])
    conversation.expect(.card("constraint-later"), cards: cards)
    await conversation.open()
    #expect(cards.pending.map(\.id) == ["constraint-older", "constraint-later"])
    #expect(conversation.revealedMessage == "card-constraint-older")
    #expect(conversation.revealError == nil)
    let first = try #require(conversation.window?.messages.first?.date)
    let slots = cards.slots(bot: "PA", zone: .gmt, notBefore: first)
    let rows = TranscriptRow.rows(conversation.window?.messages ?? [], calendar: .current, cards: slots)
    let index = try #require(rows.firstIndex { $0.id == "card-constraint-older" })
    try #require(index > 0 && index + 1 < rows.count)
    #expect(rows[index - 1].id == "23/0" && rows[index + 1].id == "24/0")
  }

  @Test func aMissingWaitingRuleDoesNotOpenAnUnrelatedPendingCard() async {
    twoWaitingRules(missingOlder: true)
    let conversation = conversation()
    let cards = cards([])
    conversation.expect(.card("constraint-older"), cards: cards)
    await conversation.open()
    #expect(conversation.revealedMessage == nil)
    #expect(conversation.revealError == ConversationStore.stillWaiting)
    #expect(conversation.waitingCardId == "constraint-older")
    await conversation.revealUnread(MessageReference(entryId: "58", messageIndex: 0))
    #expect(conversation.revealedMessage == "58/0" && conversation.landedOnUnread)
    #expect(conversation.revealError == ConversationStore.stillWaiting)
    #expect(conversation.waitingCardId == "constraint-older")
    twoWaitingRules(missingOlder: false)
    await cards.refresh()
    await conversation.resumeWaitingCard(in: cards)
    #expect(conversation.revealedMessage == "card-constraint-older")
    #expect(!conversation.landedOnUnread)
    #expect(conversation.waitingCardId == nil && conversation.revealError == nil)
  }

  @Test(arguments: [false, true])
  func unreadPagingKeepsTheRuleRetryUntilAnExplicitMessageReveal(fails: Bool) async {
    server.workspaceFailure = ScriptedTranscripts.missing
    let conversation = conversation()
    conversation.expect(.card("constraint-older"), cards: cards([]))
    await conversation.open()
    if fails { server.failing.insert("entry 12") }
    await conversation.revealUnread(MessageReference(entryId: "12", messageIndex: 0))
    #expect(conversation.revealedMessage == (fails ? nil : "12/0"))
    #expect(conversation.needsCardRetry && conversation.waitingCardId == "constraint-older")
    await conversation.reveal(MessageReference(entryId: "55", messageIndex: 0))
    #expect(conversation.revealedMessage == "55/0")
    #expect(conversation.revealError == nil && conversation.waitingCardId == nil)
  }

  @Test(arguments: [false, true])
  func aFailedRuleReadKeepsTheTargetEvenWithAnUnrelatedCachedCard(cached: Bool) async {
    let conversation = conversation()
    let cards = cards([])
    if cached {
      twoWaitingRules(missingOlder: true)
      server.extra["attention"] = ["items": [["target": "constraint-later"]]]
      await cards.refresh()
    }
    server.workspaceFailure = ScriptedTranscripts.missing
    conversation.expect(.card("constraint-older"), cards: cards)
    await conversation.open()
    #expect(conversation.window?.messages.last?.text == "Reply 60")
    #expect(conversation.revealedMessage == nil)
    #expect(conversation.waitingCardId == "constraint-older")
    #expect(!conversation.isInformationalRevealNotice && conversation.needsCardRetry)
    #expect(cards.phase == (cached ? .loaded : .failed))
    await conversation.resumeWaitingCard(in: cards)
    #expect(conversation.needsCardRetry && conversation.revealedMessage == nil)
    server.workspaceFailure = nil
    twoWaitingRules(missingOlder: false)
    await cards.refresh()
    await conversation.resumeWaitingCard(in: cards)
    #expect(conversation.revealedMessage == "card-constraint-older")
    #expect(conversation.revealError == nil && conversation.waitingCardId == nil)
  }

  @Test func aSignedOutCardReadDoesNotClaimTheRuleWasHandled() async {
    var ended = false
    let cards = DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok",
                                  notifications: NotificationsClient(http: server), onSignedOut: { ended = true })
    server.workspaceFailure = FakeServer.authRequired
    let conversation = conversation()
    conversation.expect(.card("constraint-older"), cards: cards)
    await conversation.open()
    #expect(ended)
    #expect(conversation.revealError == nil && conversation.waitingCardId == nil)
  }

  @Test(arguments: [false, true])
  func aWithdrawnRuleNeverOpensAnotherWaitingRule(initiallyWaiting: Bool) async {
    let conversation = conversation()
    let cards = cards([])
    twoWaitingRules(missingOlder: true)
    if !initiallyWaiting { server.extra["attention"] = ["items": [["target": "constraint-later"]]] }
    conversation.expect(.card("constraint-older"), cards: cards)
    await conversation.open()
    if initiallyWaiting {
      #expect(conversation.waitingCardId == "constraint-older")
      server.extra["attention"] = ["items": [["target": "constraint-later"]]]
      await cards.refresh()
      await conversation.resumeWaitingCard(in: cards)
    }
    #expect(conversation.waitingCardId == nil && conversation.isInformationalRevealNotice)
    #expect(conversation.revealError == "This request no longer needs your answer.")
    #expect(conversation.revealedMessage == nil && conversation.pulsedRow == nil)
    #expect(cards.pending.map(\.id) == ["constraint-later"])
  }

  @Test func theNextReadCanShowASettledRuleWithoutWaitingForAttention() async {
    let conversation = conversation()
    let cards = cards([])
    twoWaitingRules(missingOlder: true)
    conversation.expect(.card("constraint-older"), cards: cards)
    await conversation.open()
    let revision = cards.readRevision
    server.extra = ["constraintProposals": [
      ["id": "older", "text": "Ask before booking.", "kind": "always", "status": "active", "created": LongConversation.time(23)],
    ]]
    await cards.refresh()
    #expect(cards.readRevision != revision)
    await conversation.resumeWaitingCard(in: cards)
    #expect(conversation.revealedMessage == "card-constraint-older" && conversation.revealError == nil)
  }

  @Test func aLateRuleReadCannotReopenAClosedTarget() async {
    let conversation = conversation()
    let cards = cards([])
    server.workspaceFailure = ScriptedTranscripts.missing
    conversation.expect(.card("constraint-older"), cards: cards)
    await conversation.open()
    conversation.close()
    server.workspaceFailure = nil
    twoWaitingRules(missingOlder: false)
    await cards.refresh()
    await conversation.open()
    await conversation.resumeWaitingCard(in: cards)
    #expect(conversation.waitingCardId == nil && conversation.revealedMessage == nil && conversation.revealError == nil)
  }

  @Test func aRuleTheOvernightReviewProposedLandsOnItsCard() async throws {
    let conversation = conversation()
    server.extra = ["constraintProposals": [["id": "r1", "text": "Don’t read mine.", "kind": "do_not", "status": "pending", "created": LongConversation.time(40)]],
                    "attention": ["items": [["chatId": "c1", "kind": "input", "target": "constraint-r1"]]]]
    conversation.expect(.card("constraint-r1"), cards: cards([]))
    await conversation.open()
    #expect(conversation.revealedMessage == "card-constraint-r1" && conversation.revealError == nil)
  }

  @Test func aDecisionResultLandsOnItsSettledCard() async throws {
    let conversation = conversation()
    let cards = cards([CardFixtures.send(status: "denied", created: LongConversation.time(40))])
    conversation.expect(.journal("decision-policy-p1"), cards: cards)
    await conversation.open()
    #expect(conversation.revealedMessage == "card-policy-p1")
  }

  @Test func closingWhileCardsLoadLandsNowhere() async throws {
    let conversation = conversation()
    await conversation.open()
    conversation.expect(.card("policy-p1"), cards: cards([CardFixtures.send(created: LongConversation.time(23))]))
    conversation.close()
    try await Task.sleep(for: .milliseconds(60))
    #expect(conversation.revealedMessage == nil)
  }

  @Test func aSignedOutReadEndsTheSignIn() async {
    var ended = false
    let conversation = ConversationStore(chatId: "c1", address: address, cookie: "tok", client: TranscriptClient(http: SignedOutServer()), minimumGap: .zero) { ended = true }
    conversation.expect(.journal("reply-12"))
    await conversation.open()
    #expect(ended && conversation.window == nil && conversation.revealedMessage == nil)
  }

  @Test func landingAboveTheWindowKeepsTheOfflineCopy() async throws {
    let cache = TranscriptCache(directory: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
    defer { cache.wipe() }
    let first = conversation(cache: cache)
    await first.open()
    first.expect(.journal("reply-12"))
    try await wait { first.window?.messages.first?.text == "Reply 10" && first.window?.messages.last?.text == "Reply 60" }
    first.close()
    let saved = try #require(cache.load(chatId: "c1"))
    #expect(saved.window.messages.map(\.text) == (51...60).map { "Reply \($0)" })
  }

  @Test func arrivalDoesNotWaitForMinimumGapAndCoalescesConcurrentCardRefreshes() async throws {
    let conversation = ConversationStore(
      chatId: "c1",
      address: address,
      cookie: "tok",
      client: TranscriptClient(http: server),
      minimumGap: .seconds(5)
    )
    let cardStore = cards([CardFixtures.send(created: LongConversation.time(58))])
    conversation.showNotificationPreview(
      NotificationPreview(title: "PA", body: "Send invoice to Alex", cardId: "policy-p1", isNeedsYou: true)
    )
    #expect(conversation.arrivalPreview?.body == "Send invoice to Alex")
    let clock = ContinuousClock()
    let started = clock.now
    async let firstRefresh = cardStore.refresh()
    async let secondRefresh = cardStore.refresh()
    conversation.expect(.card("policy-p1"), cards: cardStore)
    await conversation.open()
    _ = await (firstRefresh, secondRefresh)
    let elapsed = started.duration(to: clock.now)
    #expect(elapsed < .seconds(2))
    #expect(conversation.revealedMessage == "card-policy-p1")
    #expect(conversation.arrivalPreview == nil)
  }
}

private struct SignedOutServer: HTTPClient {
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult { FakeServer.authRequired }
}

@Suite struct JournalRowTests {
  @Test func theJournalEntryNamesTheRowTheWebNames() throws {
    let input = #"{"id":1,"kind":"botroom.input","journalEntryId":"message-r1","model":[{"role":"user","content":"Ask","timestamp":1}]}"#
    let reply = #"{"id":2,"kind":"pi.assistant","journalEntryId":"reply-r1","model":[{"role":"assistant","content":"First","timestamp":2},{"role":"assistant","content":"Last","timestamp":3}]}"#
    let page = try #require(TranscriptPage.decode(RecordedTranscript.page([input, reply], start: 0, total: 2, firstId: 1, lastId: 2).body))
    #expect(page.messages.map(\.journalId) == ["message-r1", nil, "reply-r1"])
  }
}

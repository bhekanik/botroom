import Foundation
import Observation

public struct TranscriptWindow: Sendable, Equatable {
  public internal(set) var workFacts: [TranscriptWorkFact]
  public internal(set) var preferenceCalls: [PreferenceCall]
  public internal(set) var searchSetups: [SearchSetupMark]
  public internal(set) var messages: [TranscriptMessage]
  public internal(set) var start: Int
  public internal(set) var firstId: String?
  public internal(set) var lastId: String?
  var end: Int?
  public var hasLater: Bool { end == nil }
  public internal(set) var total: Int
  public internal(set) var hasEarlier: Bool
  public internal(set) var liveText: String?
  private var lastRun: String?

  init(page: TranscriptPage) {
    workFacts = page.workFacts ?? []
    preferenceCalls = page.preferenceCalls ?? []
    searchSetups = page.searchSetups ?? []
    messages = page.messages
    start = page.window.start
    firstId = page.window.firstId
    lastId = page.window.lastId
    end = page.window.hasLater ? nil : page.window.total
    total = page.window.total
    hasEarlier = page.window.hasEarlier
    liveText = page.liveText
    lastRun = Self.lastRun(of: page)
  }

  private static func lastRun(of page: TranscriptPage) -> String? {
    page.lastRun ?? page.messages.last { $0.runId != nil }?.runId
  }

  private static func continuing(_ messages: [TranscriptMessage], run: String?) -> [TranscriptMessage] {
    guard let run else { return messages }
    var joined = messages
    for index in joined.indices {
      guard joined[index].runId == nil else { break }
      if joined[index].output == nil { joined[index].runId = run }
    }
    return joined
  }

  private static func continuing(_ facts: [TranscriptWorkFact], run: String?) -> [TranscriptWorkFact] {
    guard let run else { return facts }
    var joined = facts
    for index in joined.indices {
      guard joined[index].runId == nil else { break }
      joined[index].runId = run
    }
    return joined
  }

  enum Merge: Equatable { case merged(TranscriptWindow), rewritten }

  func merge(_ page: TranscriptPage, cursor: TranscriptCursor) -> Merge {
    let held = Set(messages.map(\.id))
    let fresh = page.messages.filter { !held.contains($0.id) }
    var next = self
    next.preferenceCalls = PreferenceCall.joined(preferenceCalls, page.preferenceCalls ?? [])
    next.searchSetups = SearchSetupMark.joined(searchSetups, page.searchSetups ?? [])
    let knownFacts = Set(workFacts.map(\.id))
    let freshFacts = (page.workFacts ?? []).filter { !knownFacts.contains($0.id) }
    switch cursor {
    case .tail, .entry, .journal:
      return .merged(TranscriptWindow(page: page))
    case .before:
      guard page.window.firstId != nil else {
        next.hasEarlier = false
        return .merged(next)
      }
      guard page.window.start < start else { return .rewritten }
      next.workFacts = freshFacts + Self.continuing(workFacts, run: Self.lastRun(of: page))
      next.messages = fresh + Self.continuing(messages, run: Self.lastRun(of: page))
      next.start = page.window.start
      next.firstId = page.window.firstId
      next.hasEarlier = page.window.hasEarlier
    case .after:
      guard page.window.total >= total else { return .rewritten }
      if page.window.firstId != nil {
        if let end, page.window.start != end { return .rewritten }
        if end == nil, page.window.start < start { return .rewritten }
        next.lastId = page.window.lastId ?? lastId
      }
      next.workFacts = workFacts + Self.continuing(freshFacts, run: lastRun)
      next.messages = messages + Self.continuing(fresh, run: lastRun)
      next.lastRun = Self.lastRun(of: page) ?? lastRun
      next.end = page.window.hasLater ? nil : page.window.total
      next.total = page.window.total
    }
    return .merged(next)
  }
}

public struct NotificationPreview: Equatable, Sendable {
  public let title: String
  public let body: String
  public let cardId: String?
  public let isNeedsYou: Bool

  public init(title: String, body: String, cardId: String? = nil, isNeedsYou: Bool = false) {
    self.title = title
    self.body = body
    self.cardId = cardId
    self.isNeedsYou = isNeedsYou
  }
}

@MainActor
@Observable
public final class ConversationStore {
  public enum Phase: Equatable, Sendable { case idle, loading, loaded, failed }

  public let chatId: String
  public let attention: ConversationAttention?
  public private(set) var receipts: [TranscriptReceipt] = []
  public private(set) var window: TranscriptWindow?
  public private(set) var phase: Phase = .idle
  public private(set) var loadingEarlier = false
  public private(set) var cacheWriteFailed = false
  public private(set) var view: TranscriptView
  public private(set) var viewError: String?
  public private(set) var changingView = false
  private var requestedView: TranscriptView
  public var readingAnchor: String?
  public var readingAnchorOffset: Double = 0
  public private(set) var revealedMessage: String?
  public private(set) var revealRevision = 0
  public private(set) var revealError: String?
  public private(set) var waitingCardId: String?
  public var isInformationalRevealNotice: Bool { revealError == Self.alreadyHandled || revealError == Self.noLongerWaiting }
  public var needsCardRetry: Bool { revealError == Self.cardReadFailed }
  public var canOpenRequests: Bool { revealError == Self.stillWaiting }
  public func clearRevealError() { setRevealError(nil) }
  public private(set) var landsOnTarget = false
  public private(set) var landedOnUnread = false
  public private(set) var pulsedRow: String?
  public private(set) var isFresh = false
  public private(set) var pulseRevision = 0
  public private(set) var arrivalPreview: NotificationPreview?
  @ObservationIgnored private var arrival: Arrival?
  @ObservationIgnored private var opened = false
  @ObservationIgnored private var landings = 0
  @ObservationIgnored private var visit: UUID?
  @ObservationIgnored private var detachedFromCache = false
  @ObservationIgnored private var revealDismissTask: Task<Void, Never>?
  private struct Arrival { let anchor: ConversationAnchor; let cards: DecisionCardStore? }

  private let address: BotroomAddress
  private let cookie: String
  private let client: TranscriptClient
  private let minimumGap: Duration
  private let revealNoticeLifetime: Duration
  private let cache: TranscriptCache?
  @ObservationIgnored private var cachedPages: [TranscriptPage] = []
  private let onSignedOut: @MainActor () -> Void
  @ObservationIgnored var closedBeforeReading: @MainActor () -> Void = {}
  private var reading = false
  private var urgentRead = false
  private var intents = TranscriptReadIntents()
  private var lastReadStart: ContinuousClock.Instant?
  private var generation = 0
  private var closed = false

  public init(chatId: String, address: BotroomAddress, cookie: String, client: TranscriptClient = TranscriptClient(),
              minimumGap: Duration = .milliseconds(60), revealNoticeLifetime: Duration = .seconds(4), cache: TranscriptCache? = nil, view: TranscriptView = .standard, attention: ConversationAttention? = nil, onSignedOut: @escaping @MainActor () -> Void = {}) {
    self.chatId = chatId
    self.attention = attention
    self.address = address
    self.cookie = cookie
    self.client = client
    self.minimumGap = minimumGap
    self.revealNoticeLifetime = revealNoticeLifetime
    self.cache = cache
    self.view = view
    self.requestedView = view
    if let saved = cache?.load(chatId: chatId, view: view) {
      cachedPages = saved.pages
      receipts = saved.pages.flatMap { $0.receipts ?? [] }
      window = saved.window
      phase = .loaded
    } else if let saved = cache?.load(chatId: chatId, view: view == .nerd ? .standard : .nerd) {
      if view == .standard {
        cachedPages = saved.pages.map {
          TranscriptPage(entryIds: $0.entryIds, messages: $0.messages, window: $0.window, liveText: nil, receipts: $0.receipts, preferenceCalls: $0.preferenceCalls, searchSetups: $0.searchSetups, lastRun: $0.lastRun)
        }
        var projected = saved.window
        projected.workFacts = []
        window = projected
      } else {
        self.view = .standard
        intents = TranscriptReadIntents(view: true)
        cachedPages = saved.pages
        window = saved.window
      }
      receipts = saved.pages.flatMap { $0.receipts ?? [] }
      phase = .loaded
    }
    self.onSignedOut = onSignedOut
  }

  func prepareUnreadVisit() {
    attention?.prepareVisit()
    attention?.preview(window: window, receipts: receipts)
  }

  public func open() async {
    closed = false
    opened = true
    cache?.touch(chatId: chatId)
    let reopenLatest = arrival == nil && readingAnchor == nil && window?.hasLater == true
    if reopenLatest {
      detachedFromCache = false
      if let saved = cache?.load(chatId: chatId, view: view) {
        cachedPages = saved.pages
        receipts = saved.pages.flatMap { $0.receipts ?? [] }
        window = saved.window
      } else {
        window = nil
        receipts = []
      }
      intents.opened(hasWindow: false)
    } else {
      intents.opened(hasWindow: window != nil)
    }
    prepareUnreadVisit()
    if arrival != nil { await land() } else { urgentRead = true; await readPending() }
  }

  public func showNotificationPreview(_ preview: NotificationPreview) {
    arrivalPreview = preview
  }

  public func clearNotificationPreview() {
    arrivalPreview = nil
  }

  public func prefetch(anchor: ConversationAnchor?, cards: DecisionCardStore?) {
    closed = false
    cache?.touch(chatId: chatId)
    urgentRead = true
    if let anchor {
      expect(anchor, cards: cards)
    }
    if intents.hasWork == false {
      intents.opened(hasWindow: window != nil)
    }
    Task { await readPending() }
  }

  public func begin(_ visit: UUID) { self.visit = visit }

  @discardableResult public func leave(_ visit: UUID, readingAnchor anchor: String?, offset: Double) -> Bool {
    guard self.visit == visit else { return false }
    self.visit = nil
    if landedOnUnread {
      readingAnchor = nil
      readingAnchorOffset = 0
    } else {
      readingAnchor = anchor
      readingAnchorOffset = offset
    }
    close()
    return true
  }

  public func close() {
    let unfinished = !closed && (reading || intents.hasWork)
    closed = true
    isFresh = false
    attention?.close()
    generation &+= 1
    landings &+= 1
    intents.closed()
    loadingEarlier = false
    if arrival == nil {
      landsOnTarget = false
      landedOnUnread = false
    }
    revealedMessage = nil
    setRevealError(nil)
    pulsedRow = nil
    if unfinished { closedBeforeReading() }
  }

  static let alreadyHandled = "That item was already handled."
  static let stillWaiting = "This request is waiting but can’t be shown here."
  static let cardReadFailed = "Couldn’t load this request."
  static let noLongerWaiting = "This request no longer needs your answer."

  private static func stillOpen(_ arrival: Arrival) -> Bool {
    guard case .card(let id) = arrival.anchor else { return false }
    if id == SetupAsk.cardId, case .setup(let ask) = arrival.cards?.setup?.content { return ask.isUnfinished }
    return arrival.cards?.waiting.contains(id) == true || arrival.cards?.pending.contains(where: { $0.id == id }) == true
  }

  var isFollowing: Bool { !closed }
  var isOpen: Bool { opened && !closed }

  private func setRevealError(_ message: String?, waitingFor: String? = nil, autoDismiss: Bool = false) {
    revealDismissTask?.cancel()
    revealDismissTask = nil
    waitingCardId = waitingFor
    revealError = message
    guard autoDismiss, let message, revealNoticeLifetime > .zero else { return }
    let lifetime = revealNoticeLifetime
    revealDismissTask = Task { @MainActor [weak self] in
      try? await Task.sleep(for: lifetime)
      guard !Task.isCancelled, let self, self.revealError == message else { return }
      self.revealError = nil
      self.revealDismissTask = nil
    }
  }

  public func expect(_ anchor: ConversationAnchor, cards: DecisionCardStore? = nil) {
    landings &+= 1
    arrival = Arrival(anchor: anchor, cards: cards)
    landsOnTarget = true
    if case .received = anchor {
      landedOnUnread = true
      readingAnchor = nil
      readingAnchorOffset = 0
    } else {
      landedOnUnread = false
    }
    setRevealError(nil)
    if opened, !closed { Task { await land() } }
  }

  public func clearUnreadLanding() { landedOnUnread = false }

  func forgetReadingPlace() {
    readingAnchor = nil
    readingAnchorOffset = 0
  }

  public func finishPulse(_ revision: Int) {
    if pulseRevision == revision { pulsedRow = nil }
  }

  private func land() async {
    guard let arrival else { return }
    self.arrival = nil
    let started = landings
    let reveal = await reveal(for: arrival)
    guard !closed, started == landings else { return }
    if let reveal {
      if let row = reveal.row(in: window?.messages ?? []) { show(row, pulse: true) } else { intents.reveal = reveal }
    } else {
      arrivalPreview = nil
      landsOnTarget = false
      landedOnUnread = false
      readingAnchor = nil
      readingAnchorOffset = 0
      if arrival.anchor != .latest {
        if case .card(let id) = arrival.anchor, id != SetupAsk.cardId, let cards = arrival.cards {
          missingCard(id, in: cards)
        } else if case .card(let id) = arrival.anchor, Self.stillOpen(arrival) {
          setRevealError(Self.stillWaiting, waitingFor: id)
        } else {
          setRevealError(Self.alreadyHandled, autoDismiss: true)
        }
      }
    }
    await readPending()
  }

  private func reveal(for arrival: Arrival) async -> TranscriptReadIntents.Reveal? {
    switch arrival.anchor {
    case .latest:
      return nil
    case .received(let id):
      urgentRead = true
      await readPending()
      let known = (receipts + (attention?.known ?? [])).first { $0.id == id }
      let found = if let known { known } else { await attention?.locate(id) }
      return found?.message.map { .message($0, byPosition: true) }
    case .entry(let id):
      return .message(MessageReference(entryId: id, messageIndex: 0), byPosition: true)
    case .card(let id):
      urgentRead = true
      let transcriptTask = Task { await self.readPending() }
      if id == SetupAsk.cardId, let cards = arrival.cards {
        await cards.refresh()
        await cards.resumeSetup()
        await transcriptTask.value
        return cards.showsSetup(personWrote: true) ? cards.setup.map(Self.reveal) : nil
      }
      let loaded = await arrival.cards?.refresh()
      await transcriptTask.value
      guard loaded == true else { return nil }
      if let reveal = cardReveal(id, in: arrival.cards) { return reveal }
      if Self.stillOpen(arrival) || id.hasPrefix("constraint-") { return nil }
      return arrival.cards?.pending.first.map(Self.reveal)
    case .journal(let id):
      if let card = arrival.anchor.settledCard {
        await arrival.cards?.refresh()
        if let reveal = cardReveal(card, in: arrival.cards) { return reveal }
      }
      return .journal(id)
    }
  }

  private func missingCard(_ id: String, in cards: DecisionCardStore) {
    switch cards.lastRead {
    case .signedOut, nil:
      setRevealError(nil)
    case .failed:
      setRevealError(Self.cardReadFailed, waitingFor: id)
    case .loaded:
      if cards.waiting.contains(id) {
        setRevealError(Self.stillWaiting, waitingFor: id)
      } else {
        setRevealError(id.hasPrefix("constraint-") ? Self.noLongerWaiting : Self.alreadyHandled, autoDismiss: true)
      }
    }
  }

  public func resumeWaitingCard(in cards: DecisionCardStore) async {
    guard isOpen, cards.chatId == chatId, let id = waitingCardId, id != SetupAsk.cardId else { return }
    guard cards.lastRead == .loaded, let reveal = cardReveal(id, in: cards) else {
      missingCard(id, in: cards)
      return
    }
    setRevealError(nil)
    landsOnTarget = true
    landedOnUnread = false
    intents.reveal = reveal
    await readPending()
  }

  private func cardReveal(_ id: String, in cards: DecisionCardStore?) -> TranscriptReadIntents.Reveal? {
    guard let cards else { return nil }
    if let record = cards.records.record(id) { return .card(row: "card-\(id)", at: record.created) }
    guard let card = cards.card(id) else { return nil }
    if card.isPending { return cards.pending.first.map(Self.reveal) }
    return card.record(bot: "", zone: .current) == nil ? nil : Self.reveal(card)
  }

  private static func reveal(_ card: DecisionCard) -> TranscriptReadIntents.Reveal { .card(row: "card-\(card.id)", at: card.created) }

  private func show(_ row: String, pulse: Bool) {
    arrivalPreview = nil
    revealedMessage = row
    revealRevision &+= 1
    if pulse {
      pulsedRow = row
      pulseRevision &+= 1
    }
  }

  public func markGone(attachment id: String) {
    guard var next = window, next.messages.contains(where: { $0.attachments?.contains { $0.id == id } == true }) else { return }
    for index in next.messages.indices {
      next.messages[index].attachments = next.messages[index].attachments?.map {
        $0.id == id ? MessageAttachment(id: $0.id, name: $0.name, mime: $0.mime, bytes: $0.bytes, status: "deleted") : $0
      }
    }
    window = next
  }

  func forgetClearedTranscript() {
    guard closed else { return }
    window = nil
    cachedPages = []
    receipts = []
    readingAnchor = nil
    readingAnchorOffset = 0
    phase = .idle
  }

  func adopt(_ update: ClosedConversationUpdates.Update) {
    guard closed, update.saved.view == view, !detachedFromCache else { return }
    if let window, update.cursor == window.lastId.map(TranscriptCursor.after),
       case .merged(var next) = window.merge(update.page, cursor: update.cursor) {
      next.liveText = update.page.liveText
      self.window = next
      let held = Set(receipts.map(\.id))
      receipts += (update.page.receipts ?? []).filter { !held.contains($0.id) }
    } else {
      guard readingAnchor == nil else { return }
      window = update.saved.window
      receipts = update.saved.pages.flatMap { $0.receipts ?? [] }
    }
    cachedPages = update.saved.pages
    phase = .loaded
  }

  public func followTail(immediate: Bool = false) {
    guard !closed, window != nil || reading || immediate else { return }
    if immediate { urgentRead = true }
    intents.forward = true
    Task { await readPending() }
  }

  public func setView(_ next: TranscriptView) async {
    requestedView = next
    if next != view { loadingEarlier = false; intents.earlier = false }
    intents.view = view != next
    if !intents.view { viewError = nil }
    await readPending()
  }

  public func retryView() async {
    intents.view = view != requestedView
    await readPending()
  }

  public func loadLatest() async {
    landedOnUnread = false
    guard !closed, window?.hasLater == true else { return }
    intents.tail = true
    await readPending()
  }

  public func loadEarlier() async {
    guard !closed, let held = window, held.hasEarlier, held.firstId != nil, !loadingEarlier else { return }
    loadingEarlier = true
    intents.earlier = true
    await readPending()
  }

  public func reveal(_ target: MessageReference) async { await reveal(target, byPosition: false) }

  public func revealUnread(_ target: MessageReference) async {
    landedOnUnread = true
    readingAnchor = nil
    readingAnchorOffset = 0
    await reveal(target, byPosition: true)
  }

  private func reveal(_ target: MessageReference, byPosition: Bool) async {
    guard !closed else { return }
    if !byPosition || waitingCardId == nil { setRevealError(nil) }
    let wanted = TranscriptReadIntents.Reveal.message(target, byPosition: byPosition)
    if let row = wanted.row(in: window?.messages ?? []) {
      show(row, pulse: false)
      return
    }
    intents.reveal = wanted
    await readPending()
  }

  func sync() async {
    guard !closed else { return }
    intents.forward = true
    await readPending()
  }

  private func readPending() async {
    guard !reading else { return }
    reading = true
    defer {
      reading = false
      if !closed, intents.hasWork {
        Task { await readPending() }
      }
    }
    while !closed, !Task.isCancelled, intents.hasWork {
      guard !closed, !Task.isCancelled else { return }
      let readingView = view
      let cursor: TranscriptCursor
      let source: TranscriptReadIntents.Reveal?
      switch intents.next(window: window) {
      case .replaceView:
        await replaceView()
        continue
      case .skippedEarlier:
        loadingEarlier = false
        continue
      case .landed(let row):
        show(row, pulse: true)
        continue
      case .read(let next, let reveal):
        cursor = next
        source = reveal
      }
      let shouldThrottle: Bool
      if urgentRead || source != nil || landsOnTarget {
        shouldThrottle = false
      } else if case .after = cursor {
        shouldThrottle = true
      } else {
        shouldThrottle = false
      }
      urgentRead = false
      if shouldThrottle, let last = lastReadStart {
        let wait = last + minimumGap - ContinuousClock.now
        if wait > .zero {
          do { try await Task.sleep(for: wait) } catch { return }
        }
      }
      guard !closed, !Task.isCancelled else { return }
      if window == nil { phase = .loading }
      let started = generation
      lastReadStart = .now
      let result = await client.read(address, cookie: cookie, chatId: chatId, cursor: cursor, view: readingView)
      guard started == generation, !closed, requestedView == readingView else { continue }
      if case .before = cursor { loadingEarlier = false }
      switch result {
      case .page, .signedOut: break
      case .staleCursor, .missing, .failed: intents.readFailed(hasWindow: window != nil)
      }
      if let source {
        finish(source, result, cursor: cursor)
      } else if apply(result, cursor: cursor) {
        intents.forward = true
      }
    }
  }

  private func finish(_ reveal: TranscriptReadIntents.Reveal, _ result: TranscriptRead, cursor: TranscriptCursor) {
    let isArrival = landsOnTarget
    if case .page(let page) = result, let row = reveal.row(in: page.messages) {
      apply(result, cursor: cursor)
      show(row, pulse: isArrival)
      if isArrival, page.window.hasLater { intents.forward = true }
      return
    }
    switch result {
    case .signedOut, .staleCursor: apply(result, cursor: cursor)
    case .page, .missing, .failed: if window == nil { intents.tail = true }
    }
    guard !closed else { return }
    arrivalPreview = nil
    landsOnTarget = false
    landedOnUnread = false
    if case .message(_, true) = reveal, waitingCardId != nil { return }
    if case .failed = result { setRevealError("Could not open that message. Try again.") }
    else if case .journal = reveal { setRevealError("That entry is no longer in this conversation.") }
    else { setRevealError("Could not open that message. Try again.") }
  }

  private func replaceView() async {
    let target = requestedView
    let started = generation
    let held = window
    changingView = true
    viewError = nil
    defer { changingView = false }
    var cursor: TranscriptCursor = held?.firstId.map { .entry($0) } ?? .tail
    var pages: [TranscriptPage] = []
    var replacement: TranscriptWindow?
    while !closed, !Task.isCancelled, generation == started, requestedView == target {
      if let last = lastReadStart {
        let wait = last + minimumGap - ContinuousClock.now
        if wait > .zero { do { try await Task.sleep(for: wait) } catch { return } }
      }
      guard !closed, !Task.isCancelled, generation == started, requestedView == target else { return }
      lastReadStart = .now
      let result = await client.read(address, cookie: cookie, chatId: chatId, cursor: cursor, view: target)
      guard !closed, generation == started, requestedView == target else { return }
      switch result {
      case .page(let page):
        let merged = replacement.map { $0.merge(page, cursor: cursor) } ?? .merged(TranscriptWindow(page: page))
        guard case .merged(let next) = merged else { viewError = "Could not update work summaries. Try again."; return }
        pages.append(page)
        replacement = next
        let coversHeldEnd = held.map { held in
          held.lastId == nil || page.window.lastId == held.lastId || page.window.start >= held.total
            || pages.contains { $0.entryIds.contains(held.lastId ?? "") }
        } ?? true
        if coversHeldEnd || !page.window.hasLater {
          view = target
          receipts = pages.flatMap { $0.receipts ?? [] }
          if window != next { window = next }
          phase = .loaded
          cachedPages = TranscriptCache.bounded(pages.map {
            TranscriptPage(entryIds: $0.entryIds, messages: $0.messages, window: $0.window, liveText: nil, receipts: $0.receipts, workFacts: $0.workFacts, preferenceCalls: $0.preferenceCalls, searchSetups: $0.searchSetups, lastRun: $0.lastRun)
          })
          if let cache { cacheWriteFailed = !cache.save(cachedPages, chatId: chatId, view: target) }
          return
        }
        guard let last = page.window.lastId, !page.entryIds.isEmpty, cursor != .after(last) else {
          viewError = "Could not update work summaries. Try again."; return
        }
        cursor = .after(last)
      case .staleCursor:
        if cursor == .tail { viewError = "The conversation changed. Try again."; return }
        cursor = .tail
        replacement = nil
        pages = []
      case .signedOut: close(); onSignedOut(); return
      case .missing, .failed: viewError = "Could not update work summaries. Try again."; return
      }
    }
  }

  private func saveForOfflineReading(_ page: TranscriptPage, cursor: TranscriptCursor) {
    guard let cache else { return }
    if case .before = cursor { return }
    switch cursor {
    case .entry, .journal: detachedFromCache = true; return
    case .tail: detachedFromCache = false
    case .before: return
    case .after: if detachedFromCache { return }
    }
    if case .after = cursor, cachedPages.isEmpty, page.entryIds.isEmpty { return }
    let pages = TranscriptCache.appending(page, to: cursor == .tail ? [] : cachedPages)
    guard pages != cachedPages || cacheWriteFailed else { return }
    cachedPages = pages
    cacheWriteFailed = !cache.save(pages, chatId: chatId, view: view)
  }

  @discardableResult
  private func apply(_ result: TranscriptRead, cursor: TranscriptCursor) -> Bool {
    switch result {
    case .page(let page):
      let base = window
      let outcome = base.map { $0.merge(page, cursor: cursor) } ?? .merged(TranscriptWindow(page: page))
      guard case .merged(var next) = outcome else {
        intents.rewritten()
        return false
      }
      next.liveText = page.liveText
      switch cursor {
      case .tail, .entry, .journal: receipts = []
      case .before, .after: break
      }
      let heldReceipts = Set(receipts.map(\.id))
      receipts += (page.receipts ?? []).filter { !heldReceipts.contains($0.id) }
      if next != window { window = next }
      if isOpen { attention?.preview(window: window, receipts: receipts) }
      phase = .loaded
      isFresh = true
      if arrivalPreview?.isNeedsYou != true { arrivalPreview = nil }
      saveForOfflineReading(page, cursor: cursor)
      if case .after = cursor { return page.window.hasLater && !page.entryIds.isEmpty }
      return false
    case .staleCursor:
      intents.rewritten()
      return false
    case .signedOut:
      close()
      onSignedOut()
      return false
    case .missing, .failed:
      if window == nil { phase = .failed }
      return false
    }
  }
}

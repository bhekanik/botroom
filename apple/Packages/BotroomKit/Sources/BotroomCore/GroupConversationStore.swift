import Foundation
import Observation

@MainActor
@Observable
public final class GroupConversationStore {
  public enum Phase: Equatable, Sendable { case idle, loading, loaded, missing, failed }
  public let groupId: String
  public private(set) var conversation: GroupConversation?
  public private(set) var phase: Phase = .idle
  public private(set) var problem: String?
  public private(set) var isSending = false
  public private(set) var composerSendCount = 0
  public private(set) var loadingEarlier = false
  public var readingAnchor: String?
  @ObservationIgnored private var visit: UUID?
  @ObservationIgnored private var pendingLanding: String?
  public var readingAnchorOffset: Double = 0
  public private(set) var storageFailed = false
  public private(set) var cacheWriteFailed = false
  public private(set) var pending: GroupPendingPost?
  public private(set) var replyTo: QuotedMessage?
  public private(set) var revealedMessage: String?
  public private(set) var revealRevision = 0
  public private(set) var addressed: [String]
  public var draft: String {
    get { draftText }
    set {
      guard newValue != draftText, pending == nil, !isSending else { return }
      draftText = newValue
      flushDraft()
    }
  }
  private var draftText = ""

  private let address: BotroomAddress
  private let cookie: String
  private let client: GroupClient
  private let storage: GroupDraftStore
  private var cache: GroupCache?
  private let minimumGap: Duration
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let onAccepted: @MainActor () -> Void
  private var members: Set<String>
  private var archived: Bool
  private var invalidated = false
  private var opened = false
  private var generation = 0
  private var reading = false
  private var intents = GroupReadIntents()
  private var held: GroupTranscriptWindow?
  private var lastReadStart: ContinuousClock.Instant?

  public init(group: GroupSummary, address: BotroomAddress, cookie: String, partition: String,
              client: GroupClient = GroupClient(), storageBase: URL? = nil, minimumGap: Duration = .milliseconds(60),
              isCurrent: @escaping @MainActor () -> Bool = { true },
              onSignedOut: @escaping @MainActor () -> Void = {}, onAccepted: @escaping @MainActor () -> Void = {}) {
    groupId = group.id
    self.cache = nil
    self.address = address
    self.cookie = cookie
    self.client = client
    self.minimumGap = minimumGap
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    self.onAccepted = onAccepted
    members = Set(group.bots)
    archived = group.archived
    let storage = GroupDraftStore(partition: partition, base: storageBase)
    self.storage = storage
    var saved: GroupDraft?
    do { saved = try storage.load(groupId: group.id) }
    catch { storageFailed = true; problem = "Could not read your saved draft on this device. It was not replaced." }
    draftText = saved?.text ?? ""
    addressed = saved?.addressed.filter { group.bots.contains($0) } ?? (group.bots.count == 1 ? group.bots : [])
    replyTo = saved?.replyTo
    pending = saved?.pending
    pending?.advance(.restarted)
    if pending?.state == .accepted {
      if pending?.spoken == nil { draftText = "" }
      replyTo = nil
      pending = nil
    }
    if pending?.state == .unknown { problem = Self.unconfirmed }
  }

  static let unconfirmed = "Could not confirm whether your message was sent. Send again retries the same message."

  func restore(from cache: GroupCache) {
    self.cache = cache
    if let saved = cache.load(groupId: groupId), let window = GroupTranscriptWindow(saved) {
      held = window; conversation = saved; phase = .loaded
    }
  }

  func discardHistory() {
    guard !opened else { return }
    held = nil; conversation = nil; phase = .idle
  }

  func membershipLost() {
    close()
    archived = true
    held = nil; conversation = nil; phase = .missing
  }

  public static let maxLength = 4000

  public var isOverLimit: Bool { draft.utf16.count > Self.maxLength }

  public var canSendVoice: Bool {
    !invalidated && isCurrent() && !archived && phase != .missing && !isSending && !storageFailed && pending == nil
  }

  public var canSend: Bool {
    !invalidated && isCurrent() && !archived && phase != .missing && !isSending && !storageFailed && pending == nil &&
      !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isOverLimit
  }

  public func reply(to item: GroupConversationItem, authorName: String? = nil) {
    guard !invalidated, isCurrent(), !archived, pending == nil, !isSending, item.kind != .system, !item.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    replyTo = QuotedMessage(target: MessageReference(entryId: item.id, messageIndex: 0), role: item.kind == .bot ? "assistant" : "user",
      text: String(item.body.prefix(32_000)), authorName: item.you ? "You" : authorName ?? item.authorName)
    flushDraft()
  }
  public func cancelReply() {
    guard !invalidated, isCurrent(), pending == nil, !isSending else { return }
    replyTo = nil; flushDraft()
  }

  public func selectRecipients(_ ids: [String]) {
    guard !invalidated, isCurrent(), pending == nil, !isSending else { return }
    var seen = Set<String>()
    addressed = ids.filter { members.contains($0) && seen.insert($0).inserted }
    flushDraft()
  }

  public func update(_ group: GroupSummary) {
    guard group.id == groupId, !invalidated, isCurrent() else { return }
    members = Set(group.bots)
    archived = group.archived
    if pending == nil { addressed.removeAll { !members.contains($0) }; flushDraft() }
  }

  public func open() async {
    guard !invalidated, isCurrent() else { return }
    opened = true
    if held == nil, let cache { restore(from: cache) }
    await refresh()
    if let id = pendingLanding {
      pendingLanding = nil
      await jump(to: id)
    }
  }

  public var isLanding: Bool { pendingLanding != nil }

  public func land(on id: String) {
    guard opened else { pendingLanding = id; return }
    Task { await jump(to: id) }
  }

  public func begin(_ visit: UUID) { self.visit = visit }

  public func isVisited(by visit: UUID) -> Bool { self.visit == visit }

  public func leave(_ visit: UUID) {
    if isVisited(by: visit) { close() }
  }

  public func close() {
    opened = false
    generation &+= 1
    clearReadIntents()
    flushDraft()
  }

  public func invalidate() {
    flushDraft()
    invalidated = true
    opened = false
    generation &+= 1
    clearReadIntents()
    conversation = nil
  }

  public func refresh() async {
    guard opened, !invalidated, isCurrent() else { return }
    intents.tail = true
    await readPending()
  }

  public func loadEarlier() async {
    guard opened, !invalidated, isCurrent(), held?.metadata.hasEarlier == true, !loadingEarlier else { return }
    loadingEarlier = true
    intents.earlier = true
    await readPending()
  }

  public func jump(to id: String) async {
    guard opened, !invalidated, isCurrent(), !id.isEmpty else { return }
    if held?.entryIds.contains(id) == true { reveal(id); return }
    intents.landing = id
    intents.landingOffset = 0
    intents.landingReveals = true
    await readPending()
  }

  private func clearReadIntents() {
    intents.cleared()
    loadingEarlier = false
  }

  private func readPending() async {
    guard !reading else { return }
    reading = true
    defer {
      reading = false
      if opened, intents.hasWork, !invalidated, isCurrent(), !Task.isCancelled { Task { await self.readPending() } }
    }
    while intents.hasWork, opened, !invalidated, isCurrent(), !Task.isCancelled {
      let started = generation
      if let lastReadStart {
        do { try await Task.sleep(until: lastReadStart.advanced(by: minimumGap), clock: .continuous) }
        catch { return }
      }
      guard started == generation, opened, !invalidated, isCurrent(), !Task.isCancelled else { continue }
      let cursor: GroupTranscriptCursor
      let requestedOffset: Double
      let reveals: Bool
      switch intents.next(held: held) {
      case .skippedEarlier: loadingEarlier = false; continue
      case .read(let next, let offset, let reveal): cursor = next; requestedOffset = offset; reveals = reveal
      }
      lastReadStart = .now
      if conversation == nil { phase = .loading }
      do {
        let page = try await client.page(address, cookie: cookie, groupId: groupId, cursor: cursor)
        guard started == generation, opened, !invalidated, isCurrent(), !Task.isCancelled else { continue }
        if case .before = cursor { loadingEarlier = false }
        let outcome = intents.replacing || held == nil || held?.entryIds.isEmpty == true ? GroupTranscriptWindow(page).map(GroupTranscriptWindow.Merge.merged)
          : held?.merge(page, cursor: cursor)
        guard case .merged(let next) = outcome else {
          intents.pageDidNotFit(cursor, heldEnd: held.map { $0.start + $0.entryIds.count }, pageStart: page.window?.start,
                                anchor: readingAnchor, offset: readingAnchorOffset)
          endEarlierIfDropped()
          continue
        }
        intents.merged(cursor, hasLater: page.window?.hasLater == true)
        held = next
        let value = next.conversation(using: page)
        if conversation != value { conversation = value }
        if case .entry(let id) = cursor {
          readingAnchor = id; readingAnchorOffset = requestedOffset
          if reveals { reveal(id) }
        }
        phase = .loaded
        if let cache { cacheWriteFailed = !cache.save(value) }
        if pending == nil { problem = nil }
      } catch {
        guard started == generation, opened, !invalidated, isCurrent(), !Task.isCancelled else { continue }
        if case .before = cursor { loadingEarlier = false }
        switch error {
        case .signedOut: clearReadIntents(); onSignedOut(); return
        case .missing: clearReadIntents(); conversation = nil; held = nil; phase = .missing; return
        case .offline: problem = "You’re offline. Your draft is kept."; phase = .failed; clearReadIntents()
        case .staleCursor:
          intents.staleCursor(cursor, anchor: readingAnchor, offset: readingAnchorOffset)
          endEarlierIfDropped()
        case .unavailable(let message): problem = message; phase = .failed; clearReadIntents()
        }
      }
    }
  }

  private func endEarlierIfDropped() {
    if !intents.earlier { loadingEarlier = false }
  }

  public func send() async {
    guard canSend else { return }
    let id = UUID().uuidString.lowercased()
    do {
      let body = try GroupClient.messageBody(operationId: id, content: draft.trimmingCharacters(in: .whitespacesAndNewlines), addressed: addressed, replyTo: replyTo?.target)
      pending = GroupPendingPost(operationId: id, body: body, state: .recorded)
      guard save() else { pending = nil; return }
      await postPending()
    } catch { problem = "Could not prepare your message. Your draft is kept." }
  }

  public func sendSpoken(_ text: String) async -> Bool {
    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard canSendVoice, !words.isEmpty, words.utf16.count <= 4000 else { return false }
    let id = UUID().uuidString.lowercased()
    do {
      let body = try GroupClient.messageBody(operationId: id, content: words, addressed: addressed, replyTo: replyTo?.target)
      pending = GroupPendingPost(operationId: id, body: body, state: .recorded, spoken: words)
      guard save() else { pending = nil; return false }
    } catch { return false }
    let accepted = await postPending()
    if pending?.operationId == id, pending?.state == .refused { editPending() }
    return accepted
  }

  public func sendAgain() async {
    guard !invalidated, isCurrent(), !archived, phase != .missing, !isSending,
          pending?.state == .unknown || pending?.state == .refused else { return }
    await postPending()
  }

  public func editPending() {
    guard !invalidated, isCurrent(), !isSending, pending?.state == .refused || pending?.state == .unknown else { return }
    let old = pending
    let typed = draftText
    pending = nil
    if let spoken = old?.spoken { draftText = DictationDraft.appended(spoken, to: draftText) }
    if !save() { pending = old; draftText = typed; return }
    if old?.spoken == nil { problem = nil }
  }

  public func flushDraft() {
    guard !invalidated, isCurrent() else { return }
    _ = save()
  }

  @discardableResult private func postPending() async -> Bool {
    guard var operation = pending, !invalidated, isCurrent(), !isSending else { return false }
    guard operation.advance(.posted) else { return false }
    pending = operation
    guard save() else { pending?.advance(.unconfirmed); return false }
    isSending = true
    if operation.spoken == nil { composerSendCount += 1 }
    problem = nil
    let result = await client.post(address, cookie: cookie, groupId: groupId, body: operation.body)
    isSending = false
    guard !invalidated, isCurrent(), pending?.operationId == operation.operationId else { return false }
    switch result {
    case .accepted(let receipt):
      guard pending?.advance(.receiptSeen) == true else { return false }
      addressed = receipt.addressed.filter { members.contains($0) }
      pending?.receipt = receipt
      guard save() else { problem = "Your message was sent. Could not save its receipt on this device."; return true }
      let accepted = pending
      let acceptedText = draftText, acceptedQuote = replyTo
      pending = nil
      if accepted?.spoken == nil { draftText = "" }
      replyTo = nil
      if !save() { pending = accepted; draftText = acceptedText; replyTo = acceptedQuote }
      onAccepted()
      await refresh()
      return true
    case .refused(let message):
      pending?.advance(.refused)
      problem = message
      _ = save()
    case .signedOut:
      pending?.advance(.unconfirmed)
      _ = save()
      onSignedOut()
    case .offline, .unknown:
      pending?.advance(.unconfirmed)
      problem = Self.unconfirmed
      _ = save()
    }
    return false
  }

  private func reveal(_ id: String) {
    readingAnchor = id; readingAnchorOffset = 0
    revealedMessage = id; revealRevision &+= 1
  }

  @discardableResult private func save() -> Bool {
    do {
      try storage.save(GroupDraft(groupId: groupId, text: draft, addressed: addressed, pending: pending, replyTo: replyTo))
      storageFailed = false
      return true
    } catch {
      storageFailed = true
      problem = "Could not save your draft on this device. Your words are still here."
      return false
    }
  }
}

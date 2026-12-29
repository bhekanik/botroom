import Foundation
import Observation

public struct OutgoingMessage: Identifiable, Equatable, Sendable {
  public enum State: Equatable, Sendable {
    case sending
    case sent(steered: Bool)
    case checking
  }

  public let id: String
  public let text: String
  public var replyPreview: QuotedMessage? = nil
  public var attachments: [DraftAttachment] = []
  public internal(set) var state: State
  public internal(set) var slow = false
  let heldIds: Set<String>
  var runId: String? = nil
  var recovered = false
}

public enum ComposerNotice: Equatable, Sendable {
  case refused(String)
  case tooMany(until: Date)
  case checking
  case notLanded
  case mayHaveGone
  case couldntSend
  case filesExpired
  case stopUnknown
  case stopRefused(String)
}

@MainActor
@Observable
public final class ComposerStore {
  public static let maxLength = 32_000
  public static let draftDelay: Duration = .milliseconds(300)

  public let botId: String
  public let thread: String?
  public let replyRetry: ReplyRetryStore
  public let attachments: DraftAttachments
  public private(set) var starterSelection = 0

  public func useStarter(_ starter: ConversationStarter) { prefill(starter.prompt) }

  public func prefill(_ prompt: String) {
    guard usable else { return }
    draft = prompt
    starterSelection &+= 1
  }
  public var draft: String {
    didSet {
      let wasRestored = draftOperationId != nil
      draftOperationId = nil
      if draft != oldValue || wasRestored { scheduleDraftSave() }
    }
  }
  public var replyTo: QuotedMessage? {
    didSet {
      if replyTo != oldValue { draftOperationId = nil; scheduleDraftSave() }
    }
  }
  public private(set) var outgoing: [OutgoingMessage] = []
  public private(set) var notice: ComposerNotice?
  public private(set) var awaitingReply = false
  public private(set) var stopping = false
  public private(set) var stopPressed = false
  public private(set) var sendCount = 0
  public private(set) var composerSendCount = 0
  public private(set) var acceptedSendCount = 0

  private let address: BotroomAddress
  private let cookie: String
  private let client: CommandClient
  private let ledger: CommandLedger
  private let drafts: DraftStore
  private let draftKey: String
  private let chatId: @MainActor () -> String?
  private let openChat: @MainActor () async -> String?
  private let window: @MainActor () -> TranscriptWindow?
  private let snapshotRun: @MainActor () -> (id: String, readStarted: ContinuousClock.Instant)?
  private let snapshotStopRetry: @MainActor () -> RunStopRetry?
  private let refreshAfterStopRefusal: @MainActor () -> Void
  private let onSignedOut: @MainActor () -> Void
  private let slowAfter: Duration
  private var draftSave: Task<Void, Never>?
  private var draftOperationId: String?
  private var retryId: String?
  private var stopIds: [String: String] = [:]
  private var lastStoppedRun: String?
  private var dismissedStops: Set<String> = []
  private var lastStopResponse: (id: String, refusedAt: ContinuousClock.Instant?)?
  private var receiptRunId: String?
  private var receiptObservedAt: ContinuousClock.Instant?
  private var lastMessageAtSend: String?
  public private(set) var draftStorageFailed = false
  public private(set) var busy = false
  public private(set) var recovering = false
  public private(set) var recoverable: [PendingOperation] = []
  private let isCurrent: @MainActor () -> Bool
  private var invalidated = false
  private var recoveryWake: Task<Void, Never>?
  private var confirmedInputs: Set<String> = []
  private var outcomeWatch: Task<Void, Never>?
  private var recovered = false
  private var hasUnresolvedSubmit = false
  private var usable: Bool { !invalidated && isCurrent() }

  public func invalidate() {
    invalidated = true
    draftSave?.cancel()
    recoveryWake?.cancel()
    outcomeWatch?.cancel()
    attachments.invalidate()
    replyRetry.invalidate()
  }

  private func refreshRecoverable() {
    let submits = ledger.load().filter { $0.kind == .chatSubmit && $0.belongs(botId: botId, thread: thread) }
    recoverable = submits.filter { CommandProgress.isRecoverable($0.state) }
    hasUnresolvedSubmit = submits.contains { CommandProgress.blocksSending($0.state) }
  }

  public init(botId: String, address: BotroomAddress, cookie: String, partition: String, client: CommandClient = CommandClient(),
              storageBase: URL? = nil, slowAfter: Duration = .seconds(2), thread: String? = nil,
              chatId: @escaping @MainActor () -> String?, openChat: @escaping @MainActor () async -> String?,
              window: @escaping @MainActor () -> TranscriptWindow?,
              snapshotRun: @escaping @MainActor () -> (id: String, readStarted: ContinuousClock.Instant)? = { nil },
              snapshotStopRetry: @escaping @MainActor () -> RunStopRetry? = { nil },
              refreshAfterStopRefusal: @escaping @MainActor () -> Void = {},
              isCurrent: @escaping @MainActor () -> Bool = { true }, onSignedOut: @escaping @MainActor () -> Void = {}) {
    self.isCurrent = isCurrent
    self.botId = botId
    self.thread = thread
    self.address = address
    self.cookie = cookie
    self.client = client
    let commandLedger = CommandLedger(partition: partition, base: storageBase)
    self.ledger = commandLedger
    self.drafts = DraftStore(partition: partition, base: storageBase)
    self.chatId = chatId
    self.openChat = openChat
    self.window = window
    self.snapshotRun = snapshotRun
    self.snapshotStopRetry = snapshotStopRetry
    self.refreshAfterStopRefusal = refreshAfterStopRefusal
    self.onSignedOut = onSignedOut
    self.slowAfter = slowAfter
    self.replyRetry = ReplyRetryStore(botId: botId, thread: thread, address: address, cookie: cookie, client: client, ledger: commandLedger,
                                     chatId: chatId, window: window, isCurrent: isCurrent, onSignedOut: onSignedOut)
    let draftKey = Self.draftKey(botId: botId, thread: thread)
    self.draftKey = draftKey
    let savedDraft = drafts.loadDraft(botId: draftKey)
    self.draft = savedDraft?.text ?? ""
    self.replyTo = savedDraft?.replyTo
    self.draftOperationId = savedDraft?.restoredFromOperationId
    self.attachments = DraftAttachments(items: savedDraft?.attachments ?? [], address: address, cookie: cookie, client: AttachmentClient(http: client.http),
                                        files: AttachmentFiles(partition: partition, botId: draftKey, base: storageBase),
                                        openChat: { if let known = chatId() { known } else { await openChat() } }, isUsable: isCurrent, onSignedOut: onSignedOut)
    self.attachments.changed = { [weak self] in self?.attachmentsChanged() }
    self.attachments.isHeld = { [weak self] id in self?.heldFiles.contains(id) ?? true }
    self.attachments.sweep(keeping: heldFiles)
    self.replyRetry.commandIsReady = { [weak self] in
      guard let self else { return false }
      return self.canSendAgain(connected: true) && !self.awaitingReply && !self.stopPressed && !self.stopping
    }
    self.replyRetry.didConfirmRun = { [weak self] runId in self?.rememberReceiptRun(runId) }
    dismissedStops = Set(ledger.load().filter { $0.kind == .runStop && $0.errorCode == Self.dismissedStop }.map(\.id))
    refreshRecoverable()
  }

  static func draftKey(botId: String, thread: String?) -> String { thread.map { "\(botId)\n\($0)" } ?? botId }

  public var trimmedIsEmpty: Bool { draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  public var isOverLimit: Bool { draft.utf16.count > Self.maxLength }
  public var isOverBodyLimit: Bool {
    CommandClient.submitBody(operationId: "00000000-0000-0000-0000-000000000000", text: draft, replyTo: replyTo?.target,
                             attachmentIds: attachments.items.map(\.attachmentId)).count > 64 * 1024
  }

  public func canSend(connected: Bool, working: Bool = false, now: Date = .now) -> Bool {
    canSendAgain(connected: connected, now: now) && !trimmedIsEmpty && !isOverLimit && !isOverBodyLimit
      && attachments.allReady
  }

  private var heldFiles: Set<String> {
    Set(ledger.load().filter { $0.belongs(botId: botId, thread: thread) && $0.kind == .chatSubmit && $0.state != .settled }.flatMap { $0.attachments ?? [] }.map(\.id))
  }

  private func attachmentsChanged() {
    guard usable else { return }
    draftOperationId = nil
    flushDraft()
  }

  public func canSendAgain(connected: Bool, now: Date = .now) -> Bool {
    var rateLimited = false
    if case .tooMany(let until) = notice, until > now { rateLimited = true }
    return CommandProgress.SendGate(usable: usable, connected: connected, busy: busy, retryBusy: replyRetry.busy, retryAwaitingRun: replyRetry.awaitingRun,
                                    retryPending: replyRetry.pending != nil, recovering: recovering, hasUnresolvedSubmit: hasUnresolvedSubmit,
                                    rateLimited: rateLimited).allowsSend
  }

  public func send(working: Bool) async {
    guard canSend(connected: true, working: working) else { return }
    attachments.commitRemoval()
    busy = true
    defer { busy = false }
    let restoredFrom = draftOperationId
    if attachments.items.contains(where: { $0.isStale(chatId: chatId(), now: .now) }) {
      guard await attachments.renewStale(chatId: chatId()), usable, !trimmedIsEmpty else { return }
      if let restoredFrom { close(restoredFrom) }
    }
    let text = draft
    let files = attachments.items
    if let entry = recoverable.first(where: { $0.text == text && $0.replyPreview?.target == replyTo?.target && $0.state == .notAccepted
                                        && ($0.attachments ?? []).map(\.attachmentId) == files.map(\.attachmentId) }) {
      self.retryId = nil
      notice = nil
      draft = ""
      replyTo = nil
      attachments.clear()
      flushDraft()
      await post(entry, working: working)
      return
    }
    retryId = nil
    notice = nil
    let id = CommandClient.newOperationId()
    var entry = PendingOperation(id: id, kind: .chatSubmit, target: chatId() ?? "",
                                 body: CommandClient.submitBody(operationId: id, text: text, replyTo: replyTo?.target,
                                                                attachmentIds: files.map(\.attachmentId)), botId: botId, thread: thread)
    entry.replyPreview = replyTo
    entry.attachments = files.isEmpty ? nil : files
    do { try ledger.upsert(entry) } catch {
      notice = .couldntSend
      return
    }
    if draft == text { draft = ""; replyTo = nil }
    if attachments.items == files { attachments.clear() }
    flushDraft()
    await post(entry, working: working)
  }

  @discardableResult public func ask(_ words: String, working: Bool) -> Task<Void, Never>? {
    let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, text.utf16.count <= Self.maxLength, canSendAgain(connected: true) else { return nil }
    let id = CommandClient.newOperationId()
    let held = recoverable.first { $0.text == text && $0.replyPreview == nil && $0.state == .notAccepted && $0.attachments == nil }
    let entry = held ?? PendingOperation(id: id, kind: .chatSubmit, target: chatId() ?? "", body: CommandClient.submitBody(operationId: id, text: text), botId: botId, thread: thread)
    do { try ledger.upsert(entry) } catch { return nil }
    busy = true
    retryId = nil
    notice = nil
    return Task {
      await post(entry, working: working, fromComposer: false)
      busy = false
    }
  }

  private func post(_ recorded: PendingOperation, working: Bool, fromComposer: Bool = true) async {
    var entry = recorded
    guard usable, let text = entry.text else { return }
    let held = Set((window()?.messages ?? []).filter { $0.speaker == .person && $0.text == text }.map(\.id))
    outgoing.removeAll { $0.id == entry.id }
    outgoing.append(OutgoingMessage(id: entry.id, text: text, replyPreview: entry.replyPreview, attachments: entry.attachments ?? [], state: .sending, heldIds: held))
    lastMessageAtSend = window()?.messages.last(where: { $0.output == nil })?.id
    awaitingReply = true
    sendCount += 1
    if fromComposer { composerSendCount += 1 }
    let slowTimer = Task { [weak self, slowAfter, id = entry.id] in
      try? await Task.sleep(for: slowAfter)
      guard !Task.isCancelled, let self, self.usable, let index = self.outgoing.firstIndex(where: { $0.id == id }),
            self.outgoing[index].state == .sending else { return }
      self.outgoing[index].slow = true
    }
    defer { slowTimer.cancel() }
    if entry.target.isEmpty {
      let opened = await openChat()
      guard usable else { return }
      guard let opened else { giveBack(&entry, notice: .couldntSend, retry: true); return }
      entry.target = opened
    }
    entry.advance(.posted)
    entry.lastAttemptAt = .now
    do { try ledger.upsert(entry) } catch {
      giveBack(&entry, notice: .couldntSend, retry: true)
      return
    }
    refreshRecoverable()
    let result = await client.submit(address, cookie: cookie, chatId: entry.target, body: entry.body)
    slowTimer.cancel()
    guard usable else { return }
    switch result {
    case .accepted(let receipt):
      accept(&entry, receipt, steered: working)
    case .refused(let message):
      giveBack(&entry, notice: .refused(message), retry: false)
    case .tooMany(let seconds):
      giveBack(&entry, notice: .tooMany(until: .now.addingTimeInterval(TimeInterval(seconds))), retry: true)
    case .offline:
      giveBack(&entry, notice: .couldntSend, retry: true)
    case .unknown:
      entry.advance(.answerLost)
      try? ledger.upsert(entry)
      update(entry.id) { $0.state = .checking; $0.slow = false }
      notice = .checking
      await resolve(entry, working: working)
    case .signedOut:
      outgoing.removeAll { $0.id == entry.id }
      awaitingReply = false
      onSignedOut()
    }
  }

  private func resolve(_ unresolved: PendingOperation, working: Bool) async {
    var entry = unresolved
    let result = await client.readOperation(address, cookie: cookie, operationId: entry.id)
    guard usable else { return }
    switch result {
    case .receipt(let receipt):
      notice = nil
      clearRestoredDraft(for: entry)
      accept(&entry, receipt, steered: working)
    case .notFound:
      giveBack(&entry, notice: .notLanded, retry: true)
    case .failed:
      guard entry.advance(.answerLost) else {
        notice = nil
        update(entry.id) { $0.state = .sent(steered: false); $0.runId = entry.runId }
        if let window = window() { settle(with: window) }
        return
      }
      outgoing.removeAll { $0.id == entry.id }
      awaitingReply = false
      restoreDraft(from: entry)
      flushDraft()
      try? ledger.upsert(entry)
      refreshRecoverable()
      retryId = entry.id
      notice = .mayHaveGone
    case .signedOut:
      outgoing.removeAll { $0.id == entry.id }
      awaitingReply = false
      onSignedOut()
    }
  }

  public func check() async {
    guard usable, !busy else { return }
    if notice == .stopUnknown, let run = lastStoppedRun {
      if let retry = stopRetry, retry.runId == run, retry.operationId == stopIds[run] {
        await retryStop()
      } else {
        await checkUnknownStop(runId: run)
      }
      return
    }
    guard let retryId = retryId ?? recoverable.first(where: { $0.state == .unknown })?.id, let entry = ledger.entry(retryId) else { notice = nil; return }
    busy = true
    defer { busy = false }
    notice = .checking
    await resolve(entry, working: false)
  }

  private func storedStopRevision(_ id: String) -> Int? {
    struct Body: Decodable { let expectedRevision: Int? }
    guard let body = ledger.entry(id)?.body,
          let decoded = try? JSONDecoder().decode(Body.self, from: body) else { return nil }
    return decoded.expectedRevision
  }

  private func closeStopEntry(_ id: String) {
    guard var entry = ledger.entry(id) else { return }
    entry.advance(.closed)
    try? ledger.upsert(entry)
  }

  private func checkUnknownStop(runId: String) async {
    guard usable, !stopPressed else { return }
    guard let id = stopIds[runId] else {
      notice = nil
      lastStoppedRun = nil
      return
    }
    stopPressed = true
    let read = await client.readStopOperation(address, cookie: cookie, operationId: id)
    stopPressed = false
    guard usable else { return }
    switch read {
    case .receipt(let status):
      if status == "unknown" {
        await stop(runId: runId, retry: RunStopRetry(runId: runId, operationId: id, expectedRevision: storedStopRevision(id)))
      } else if status == "pending" {
        notice = .stopUnknown
      } else {
        closeStopEntry(id)
        lastStopResponse = (id, nil)
        stopIds[runId] = nil
        lastStoppedRun = nil
        notice = nil
        refreshAfterStopRefusal()
      }
    case .notFound:
      closeStopEntry(id)
      stopIds[runId] = nil
      lastStoppedRun = nil
      notice = nil
      refreshAfterStopRefusal()
    case .failed:
      notice = .stopUnknown
    case .signedOut:
      onSignedOut()
    }
  }

  private func accept(_ entry: inout PendingOperation, _ receipt: SubmitReceipt, steered: Bool) {
    if !outgoing.contains(where: { $0.id == entry.id }), let text = entry.text {
      outgoing.append(OutgoingMessage(id: entry.id, text: text, replyPreview: entry.replyPreview, attachments: entry.attachments ?? [], state: .checking, heldIds: [], recovered: true))
    }
    let joinedRun = steered && receipt.runId != nil && receipt.runId == activeRunId()
    entry.advance(.receiptSeen)
    entry.runId = receipt.runId
    acceptedSendCount += 1
    try? ledger.upsert(entry)
    attachments.forget(entry.attachments ?? [])
    refreshRecoverable()
    if let runId = receipt.runId { rememberReceiptRun(runId) }
    update(entry.id) { $0.state = .sent(steered: joinedRun); $0.slow = false; $0.runId = receipt.runId }
    if receipt.isTerminal { awaitingReply = false; stopping = false }
    else { watchOutcome(entry.id) }
    if let window = window() { settle(with: window) }
  }

  private func giveBack(_ entry: inout PendingOperation, notice: ComposerNotice, retry: Bool) {
    entry.advance(.notAdmitted)
    try? ledger.upsert(entry)
    outgoing.removeAll { $0.id == entry.id }
    awaitingReply = false
    restoreDraft(from: entry)
    retryId = retry ? entry.id : nil
    self.notice = notice
    flushDraft()
    if !retry, draftOperationId == entry.id, !draftStorageFailed {
      entry.advance(.closed)
      try? ledger.upsert(entry)
    }
    refreshRecoverable()
  }

  public func settle(with window: TranscriptWindow) {
    guard usable else { return }
    replyRetry.reconcile(window)
    let persons = window.messages.filter { $0.speaker == .person }
    for message in outgoing {
      guard case .sent = message.state else { continue }
      if let matched = persons.first(where: { $0.text == message.text && $0.replyTo?.target == message.replyPreview?.target && !confirmedInputs.contains($0.id) && (message.recovered || !message.heldIds.contains($0.id)) && (message.runId == nil || $0.runId == message.runId) }) {
        confirmedInputs.insert(matched.id)
        outgoing.removeAll { $0.id == message.id }
        settle(message.id)
      }
    }
    if awaitingReply, let last = window.messages.last(where: { $0.output == nil }), last.id != lastMessageAtSend, last.speaker == .bot {
      awaitingReply = false
    }
  }

  public func activityChanged() {
    awaitingReply = false
    stopping = false
  }

  public func canDismissNotice(now: Date = .now) -> Bool {
    switch notice {
    case .tooMany(let until): until <= now
    case .checking, nil: false
    case .refused, .notLanded, .mayHaveGone, .couldntSend, .filesExpired, .stopUnknown, .stopRefused: true
    }
  }

  public func dismissNotice() {
    if notice == .stopUnknown { dismissStop() } else { notice = nil }
  }

  public func dismissStop() {
    guard usable, !stopPressed else { return }
    if let run = lastStoppedRun, let id = stopIds[run] {
      closeStopEntry(id)
      stopIds[run] = nil
    }
    lastStoppedRun = nil
    if let retry = stopRetry { rememberDismissed(retry) }
    switch notice {
    case .stopUnknown, .stopRefused: notice = nil
    default: break
    }
  }

  private static let dismissedStop = "dismissed"

  private func rememberDismissed(_ retry: RunStopRetry) {
    dismissedStops.insert(retry.operationId)
    var entry = ledger.entry(retry.operationId) ?? PendingOperation(id: retry.operationId, kind: .runStop, target: retry.runId,
      body: CommandClient.stopBody(operationId: retry.operationId, expectedRevision: retry.expectedRevision), botId: botId, thread: thread)
    entry.advance(.closed)
    entry.errorCode = Self.dismissedStop
    try? ledger.upsert(entry)
  }

  public func activeRunId() -> String? {
    let snapshot = snapshotRun()
    if let receiptRunId, let receiptObservedAt {
      if let snapshot, snapshot.readStarted > receiptObservedAt { return snapshot.id }
      return receiptRunId
    }
    return snapshot?.id ?? window()?.messages.last(where: { $0.speaker == .person && $0.runId != nil })?.runId ?? window()?.messages.last(where: { $0.runId != nil })?.runId
  }

  private func rememberReceiptRun(_ runId: String) {
    receiptRunId = runId
    receiptObservedAt = .now
  }

  public var hasStopFeedback: Bool {
    switch notice {
    case .stopUnknown, .stopRefused: true
    default: stopRetry != nil
    }
  }

  public var needsStopCheck: Bool {
    guard notice == .stopUnknown, let run = lastStoppedRun, let id = stopIds[run] else { return false }
    guard let retry = stopRetry else { return true }
    return retry.runId != run || retry.operationId != id
  }

  public var stopRetry: RunStopRetry? {
    guard usable, let retry = snapshotStopRetry(), retry.runId == activeRunId(), !dismissedStops.contains(retry.operationId) else { return nil }
    if let lastStopResponse, lastStopResponse.id == retry.operationId {
      guard let refusedAt = lastStopResponse.refusedAt,
            let snapshot = snapshotRun(), snapshot.readStarted > refusedAt else { return nil }
    }
    return retry
  }

  public func retryStop() async {
    guard !busy, !recovering, let retry = stopRetry else { return }
    await stop(runId: retry.runId, retry: retry)
  }

  public func stop() async {
    if stopRetry != nil {
      await retryStop()
      return
    }
    let run = activeRunId()
    guard CommandProgress.StopGate(busy: busy, recovering: recovering, retryBusy: replyRetry.busy, retryAwaitingRun: replyRetry.awaitingRun,
                                   hasUnknownSubmit: recoverable.contains(where: { $0.state == .unknown }), hasRun: run != nil).allowsStop, let run else { return }
    await stop(runId: run)
  }

  private func stop(runId: String, retry: RunStopRetry? = nil) async {
    guard usable, !stopPressed else { return }
    let id = retry?.operationId ?? stopIds[runId] ?? CommandClient.newOperationId()
    stopIds[runId] = id
    lastStoppedRun = runId
    let prior = ledger.entry(id)
    let pending = retry != nil && prior?.state == .settled ? nil : prior
    var entry = pending ?? PendingOperation(id: id, kind: .runStop, target: runId,
      body: CommandClient.stopBody(operationId: id, expectedRevision: retry?.expectedRevision), botId: botId, thread: thread)
    entry.advance(.posted)
    entry.lastAttemptAt = .now
    do { try ledger.upsert(entry) } catch { notice = .stopUnknown; return }
    stopPressed = true
    defer { stopPressed = false }
    let result = await client.stop(address, cookie: cookie, runId: runId, body: entry.body)
    guard usable else { return }
    switch result {
    case .receipt(let status):
      entry.advance(.closed)
      try? ledger.upsert(entry)
      lastStopResponse = (id, nil)
      if notice == .stopUnknown { notice = nil }
      if case .stopRefused = notice { notice = nil }
      if status == "cancellation_requested" && retry == nil { stopping = true }
    case .refused(let reason):
      entry.advance(.closed)
      try? ledger.upsert(entry)
      lastStopResponse = (id, .now)
      stopIds[runId] = nil
      lastStoppedRun = nil
      notice = .stopRefused(reason)
      refreshAfterStopRefusal()
    case .unknown:
      entry.advance(.answerLost)
      try? ledger.upsert(entry)
      notice = .stopUnknown
    case .signedOut:
      onSignedOut()
    }
  }

  public func recover(now: Date = .now) async {
    guard usable, !recovered, !busy else { return }
    attachments.resume()
    recovered = true
    recovering = true
    let entries = ledger.load(now: now).filter { $0.belongs(botId: botId, thread: thread) && $0.kind != .chatRetry && $0.state != .settled }
    var earliest: TimeInterval?
    for entry in entries {
      guard usable, !Task.isCancelled else { recovered = false; recovering = false; return }
      switch CommandProgress.recovery(kind: entry.kind, state: entry.state, lastAttemptAt: entry.lastAttemptAt, now: now) {
      case .waitForWire(let seconds):
        earliest = min(earliest ?? CommandProgress.wireGrace, seconds)
        continue
      case .offerStopCheck:
        stopIds[entry.target] = entry.id
        lastStoppedRun = entry.target
        notice = .stopUnknown
        continue
      case .leave: continue
      case .readOperation: break
      }
      guard let text = entry.text else { continue }
      let held = Set((window()?.messages ?? []).filter { $0.speaker == .person && $0.text == text }.map(\.id))
      if !outgoing.contains(where: { $0.id == entry.id }) {
        outgoing.append(OutgoingMessage(id: entry.id, text: text, replyPreview: entry.replyPreview, attachments: entry.attachments ?? [], state: .checking, heldIds: held, recovered: true))
      }
      notice = .checking
      await resolve(entry, working: false)
    }
    refreshRecoverable()
    recovering = earliest != nil
    if let delay = earliest {
      recovering = true
      recoveryWake?.cancel()
      recoveryWake = Task { [weak self] in
        try? await Task.sleep(for: .seconds(delay))
        guard !Task.isCancelled, let self, self.usable else { return }
        self.recovered = false
        await self.recover()
      }
    }
  }

  public func sendAgain(_ id: String, working: Bool) async {
    guard canSendAgain(connected: true), let entry = ledger.entry(id), entry.state == .notAccepted else { return }
    if (entry.attachments ?? []).contains(where: { $0.isStale(chatId: chatId(), now: .now) }) {
      if draftOperationId != id { restoreDraft(from: entry) }
      guard draftOperationId == id else { notice = .filesExpired; return }
      await send(working: working)
      return
    }
    busy = true
    defer { busy = false }
    clearRestoredDraft(for: entry)
    notice = nil
    await post(entry, working: working)
  }

  public func canDiscard(_ entry: PendingOperation) -> Bool {
    usable && !busy && CommandProgress.isRecoverable(entry.state) && !(entry.state == .unknown && recovering)
  }

  public func discard(_ id: String) {
    guard var entry = ledger.entry(id), entry.kind == .chatSubmit, entry.belongs(botId: botId, thread: thread), canDiscard(entry) else { return }
    let neverLanded = entry.state == .notAccepted
    guard entry.advance(.closed) else { return }
    do { try ledger.upsert(entry) } catch {
      draftStorageFailed = true
      return
    }
    if neverLanded { attachments.discard(entry.attachments ?? []) } else { attachments.release(entry.attachments ?? []) }
    if draftOperationId == id {
      draftOperationId = nil
      flushDraft()
    }
    if retryId == id { retryId = nil }
    refreshRecoverable()
    if retryId == nil, recoverable.isEmpty { clearSendNotice() }
  }

  private func clearSendNotice() {
    switch notice {
    case .refused, .notLanded, .mayHaveGone, .couldntSend, .filesExpired: notice = nil
    case .tooMany, .checking, .stopUnknown, .stopRefused, nil: break
    }
  }

  public func check(_ id: String) async {
    guard usable, !busy, let entry = ledger.entry(id), entry.state == .unknown else { return }
    busy = true
    defer { busy = false }
    retryId = id
    notice = .checking
    await resolve(entry, working: false)
  }

  private func restoreDraft(from entry: PendingOperation) {
    guard trimmedIsEmpty, replyTo == nil, attachments.isEmpty, let text = entry.text else { return }
    draft = text
    replyTo = entry.replyPreview
    attachments.restore(entry.attachments ?? [])
    draftOperationId = entry.id
  }

  private func clearRestoredDraft(for entry: PendingOperation) {
    guard draftOperationId == entry.id else { return }
    draft = ""
    replyTo = nil
    attachments.clear()
    flushDraft()
  }

  public func flushDraft() {
    draftSave?.cancel()
    draftSave = nil
    guard usable else { return }
    draftStorageFailed = !drafts.save(draft, botId: draftKey, restoredFromOperationId: draftOperationId, replyTo: replyTo, attachments: attachments.items)
  }

  private func scheduleDraftSave() {
    draftSave?.cancel()
    draftSave = Task { [weak self] in
      try? await Task.sleep(for: Self.draftDelay)
      guard !Task.isCancelled, let self, self.usable else { return }
      self.draftStorageFailed = !self.drafts.save(self.draft, botId: self.draftKey, restoredFromOperationId: self.draftOperationId, replyTo: self.replyTo,
                                                       attachments: self.attachments.items)
    }
  }

  private func watchOutcome(_ id: String) {
    outcomeWatch?.cancel()
    outcomeWatch = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(1))
        guard !Task.isCancelled, let self, self.usable, self.awaitingReply || self.stopping else { return }
        let result = await self.client.readOperation(self.address, cookie: self.cookie, operationId: id)
        guard !Task.isCancelled, self.usable else { return }
        if case .signedOut = result { self.onSignedOut(); return }
        if case .receipt(let receipt) = result, receipt.isTerminal {
          self.awaitingReply = false
          self.stopping = false
          return
        }
      }
    }
  }

  private func settle(_ id: String) {
    guard var entry = ledger.entry(id), entry.advance(.closed) else { return }
    try? ledger.upsert(entry)
    attachments.release(entry.attachments ?? [])
  }

  private func close(_ id: String) {
    guard var entry = ledger.entry(id), entry.state == .notAccepted, entry.advance(.closed) else { return }
    try? ledger.upsert(entry)
    refreshRecoverable()
  }

  public func attachmentData(_ attachment: MessageAttachment) async -> Data? {
    let kept = outgoing.flatMap(\.attachments) + attachments.items
    if let file = kept.first(where: { $0.attachmentId == attachment.id }) {
      let url = attachments.fileURL(file.id)
      return await Task.detached { try? Data(contentsOf: url) }.value
    }
    guard usable else { return nil }
    return await AttachmentClient(http: client.http).content(address, cookie: cookie, attachment: attachment)
  }

  private func update(_ id: String, _ change: (inout OutgoingMessage) -> Void) {
    guard let index = outgoing.firstIndex(where: { $0.id == id }) else { return }
    change(&outgoing[index])
  }
}

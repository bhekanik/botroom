import BotroomContract
import Foundation
import Observation

public enum ReplyRetryResult: Sendable, Equatable {
  case accepted, replayed, unknown, signedOut
  case refused(String)
}

@MainActor
@Observable
public final class ReplyRetryStore {
  public private(set) var result: ReplyRetryResult?
  private var state: ReplyRetryState = .idle
  public var busy: Bool { state.isBusy }
  public var awaitingRun: Bool { if case .awaitingRun = state { true } else { false } }
  public var pending: PendingOperation? { state.pending }
  private let botId: String
  private let thread: String?
  private let address: BotroomAddress
  private let cookie: String
  private let client: CommandClient
  private let ledger: CommandLedger
  private let chatId: @MainActor () -> String?
  private let window: @MainActor () -> TranscriptWindow?
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var invalidated = false
  private var lastRetriedFailure: String?
  @ObservationIgnored var commandIsReady: @MainActor () -> Bool = { false }
  @ObservationIgnored var didConfirmRun: @MainActor (String) -> Void = { _ in }

  init(botId: String, thread: String? = nil, address: BotroomAddress, cookie: String, client: CommandClient, ledger: CommandLedger,
       chatId: @escaping @MainActor () -> String?, window: @escaping @MainActor () -> TranscriptWindow?,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId
    self.thread = thread
    self.address = address
    self.cookie = cookie
    self.client = client
    self.ledger = ledger
    self.chatId = chatId
    self.window = window
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    lastRetriedFailure = ledger.load().last { $0.belongs(botId: botId, thread: thread) && $0.kind == .chatRetry && $0.errorCode == "accepted" }?.runId
    let stillPending = ledger.load().last { $0.belongs(botId: botId, thread: thread) && $0.kind == .chatRetry && $0.state != .settled && $0.runId != nil }
    commit(.restored(pending: stillPending, awaitingRun: failedReplyIsLatest(in: window())))
    if let current = window() { reconcile(current) }
  }

  public func invalidate() { invalidated = true }

  public func reconcile(_ window: TranscriptWindow) { reconcile(window, readByCheck: false) }

  private func reconcile(_ window: TranscriptWindow, readByCheck: Bool) {
    guard !invalidated, isCurrent() else { return }
    guard let failedRun = pending?.runId ?? (awaitingRun ? lastRetriedFailure : nil),
          let input = window.messages.last(where: { $0.replaces(run: failedRun) }) else {
      if awaitingRun, !failedReplyIsLatest(in: window) { commit(.conversationMovedOn) }
      return
    }
    let hasRunId = input.runId != nil
    guard commit(readByCheck ? .checkFoundRetry(inputHasRunId: hasRunId) : .transcriptShowedRetry(inputHasRunId: hasRunId)) else { return }
    if let runId = input.runId { didConfirmRun(runId) }
  }

  private func failedReplyIsLatest(in window: TranscriptWindow?) -> Bool {
    lastRetriedFailure != nil && window?.messages.last(where: { $0.speaker == .bot && $0.output == nil })?.runId == lastRetriedFailure
  }

  public func isRetryableFailure(_ message: TranscriptMessage) -> Bool {
    guard !invalidated, isCurrent(), message.failure != nil, message.runId != nil, message.runId != lastRetriedFailure else { return false }
    return window()?.messages.last(where: { $0.speaker == .bot && $0.output == nil })?.id == message.id
  }

  public func canRetry(_ message: TranscriptMessage) -> Bool {
    isRetryableFailure(message) && !busy && !awaitingRun && pending == nil && commandIsReady()
  }

  public func retry(_ message: TranscriptMessage) async {
    guard canRetry(message) else { return }
    await start(message, Components.Schemas.ChatRetry(operationId: CommandClient.newOperationId()))
  }

  public func canRetry(_ cut: CutReply) -> Bool {
    cut.canRetry && !invalidated && isCurrent() && cut.runId != lastRetriedFailure && !busy && !awaitingRun && pending == nil && commandIsReady()
  }

  public func retry(_ cut: CutReply) async {
    guard canRetry(cut), let message = window()?.messages.last(where: { $0.id == cut.messageId }) else { return }
    await start(message, Components.Schemas.ChatRetry(operationId: CommandClient.newOperationId()), run: cut.runId)
    await readBackIfLost()
  }

  public func canReplace(_ message: TranscriptMessage) -> Bool {
    let run = newestAttempt(at: message).runId
    return !invalidated && isCurrent() && run != nil && run != lastRetriedFailure
      && !busy && !awaitingRun && pending == nil && commandIsReady()
  }

  public func regenerate(_ message: TranscriptMessage, model: ModelRef? = nil) async {
    guard canReplace(message) else { return }
    var request = Components.Schemas.ChatRetry(operationId: CommandClient.newOperationId(), regenerate: true)
    if let model {
      request.model = .init(id: model.model, provider: model.provider)
      request.scope = "once"
    }
    await start(message, request)
    await readBackIfLost()
  }

  public func edit(_ message: TranscriptMessage, text: String) async {
    guard canReplace(message) else { return }
    await start(newestAttempt(at: message), Components.Schemas.ChatRetry(content: text, operationId: CommandClient.newOperationId()))
    await readBackIfLost()
  }

  public func dismissRefusal() {
    if case .refused = result { result = nil }
  }

  public func abandon() {
    guard !invalidated, isCurrent(), commit(.abandoned) else { return }
    result = nil
  }

  public func isPending(_ message: TranscriptMessage) -> Bool { pending != nil && pending?.runId == newestAttempt(at: message).runId }

  private func newestAttempt(at message: TranscriptMessage) -> TranscriptMessage {
    guard message.speaker == .person, let messages = window()?.messages,
          let index = messages.lastIndex(where: { $0.id == message.id }) else { return message }
    let later = messages[(index + 1)...].filter { $0.speaker == .person }.prefix { $0.retryOf != nil }
    return later.last { $0.runId != nil } ?? message
  }

  private func start(_ message: TranscriptMessage, _ request: Components.Schemas.ChatRetry, run: String? = nil) async {
    guard let chatId = chatId() else { return }
    var request = request
    let run = run ?? message.runId
    request.expectedRunId = run
    guard let body = try? JSONEncoder().encode(request) else { return }
    var entry = PendingOperation(id: request.operationId, kind: .chatRetry, target: chatId, body: body, botId: botId, thread: thread)
    entry.runId = run
    entry.sourceEntryId = message.entryId
    result = nil
    await post(entry)
  }

  private func readBackIfLost() async {
    if canCheck { await readBack() }
  }

  public func check() async {
    guard await readBack() else { return }
    if canCheck, let entry = self.pending { await repost(entry) }
  }

  private func readBack() async -> Bool {
    guard !invalidated, isCurrent(), let pending, commit(.checkStarted) else { return false }
    let cursor = pending.sourceEntryId.map(TranscriptCursor.after) ?? .tail
    let read = await TranscriptClient(http: client.http).read(address, cookie: cookie, chatId: pending.target, cursor: cursor)
    guard !invalidated, isCurrent() else { commit(.checkEnded); return false }
    switch read {
    case .page(let page): reconcile(TranscriptWindow(page: page), readByCheck: true)
    case .signedOut:
      commit(.checkEnded)
      onSignedOut()
      return false
    case .failed, .missing, .staleCursor: break
    }
    commit(.checkEnded)
    reconcileHeldWindow()
    return true
  }

  private func reconcileHeldWindow() {
    if let current = window() { reconcile(current) }
  }

  public var canCheck: Bool { if case .unresolved = state { true } else { false } }

  private func post(_ recorded: PendingOperation) async {
    guard !invalidated, isCurrent(), ReplyRetryMachine.canStartRetry(state) else { return }
    var entry = recorded
    entry.advance(.posted)
    entry.lastAttemptAt = .now
    do { try ledger.upsert(entry) } catch { commit(.ledgerWriteFailed); return }
    commit(.retryStarted(entry))
    await deliver(entry)
  }

  private func repost(_ recorded: PendingOperation) async {
    guard !invalidated, isCurrent(), let failedRun = recorded.runId,
          var request = try? JSONDecoder().decode(Components.Schemas.ChatRetry.self, from: recorded.body) else { return }
    request.expectedRunId = failedRun
    guard let body = try? JSONEncoder().encode(request) else { return }
    var entry = recorded
    entry.body = body
    entry.lastAttemptAt = .now
    try? ledger.upsert(entry)
    guard commit(.repostStarted(entry)) else { return }
    await deliver(entry)
  }

  private func deliver(_ entry: PendingOperation) async {
    let next = await client.retryReply(address, cookie: cookie, chatId: entry.target, body: entry.body)
    guard !invalidated, isCurrent() else { commit(.answerDiscarded); return }
    commit(.answered(Self.named(next, for: entry)))
    if next != .signedOut { reconcileHeldWindow() }
    if next == .replayed { await learnReplayedRun(entry) }
  }

  private func learnReplayedRun(_ entry: PendingOperation) async {
    let cursor = entry.sourceEntryId.map(TranscriptCursor.after) ?? .tail
    let read = await TranscriptClient(http: client.http).read(address, cookie: cookie, chatId: entry.target, cursor: cursor)
    guard !invalidated, isCurrent(), case .page(let page) = read,
          let runId = TranscriptWindow(page: page).messages.last(where: { $0.replaces(run: entry.runId ?? "") })?.runId else { return }
    didConfirmRun(runId)
  }

  private static func named(_ result: ReplyRetryResult, for entry: PendingOperation) -> ReplyRetryResult {
    guard case .refused(let message) = result,
          let request = try? JSONDecoder().decode(Components.Schemas.ChatRetry.self, from: entry.body) else { return result }
    if request.content != nil { return .refused("Couldn’t send your edit. \(message)") }
    return request.regenerate == true ? .refused("Couldn’t regenerate. \(message)") : result
  }

  @discardableResult
  private func commit(_ event: ReplyRetryEvent) -> Bool {
    let before = pending
    guard case .applied(let step) = ReplyRetryMachine.transition(state, event) else { return false }
    state = step.state
    if let shown = step.result { result = shown }
    for effect in step.effects {
      switch effect {
      case .rememberRetriedFailure: lastRetriedFailure = before?.runId
      case .settleLedger(let code):
        guard var row = before else { continue }
        row.advance(.closed)
        row.errorCode = code
        try? ledger.upsert(row)
      case .markLedgerUnknown:
        guard var row = before else { continue }
        row.advance(.answerLost)
        try? ledger.upsert(row)
      case .endSignIn: onSignedOut()
      }
    }
    return true
  }
}

extension TranscriptMessage {
  func replaces(run: String) -> Bool { speaker == .person && (retryOf == run || editOf == run) }
}

extension CommandClient {
  public func retryReply(_ address: BotroomAddress, cookie: String, chatId: String, body: Data) async -> ReplyRetryResult {
    var request = URLRequest(url: address.url("/api/v1/chats/\(Self.part(chatId))/retry"))
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    guard let reply = try? await http.send(request) else { return .unknown }
    switch ServerReply.v1(status: reply.status, body: reply.body) {
    case .ok(let data):
      guard let envelope = try? JSONDecoder().decode(Components.Schemas.ChatRetriedEnvelope.self, from: data) else { return .unknown }
      return envelope.data.replayed == true ? .replayed : .accepted
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      return status < 500 && code != "outcome_unknown" ? .refused(message) : .unknown
    case .notBotroom, .authError: return .unknown
    }
  }
}

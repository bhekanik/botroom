import Foundation
import Observation

public enum CardNotice: Equatable, Sendable {
  case changed, unknown, failed, expired, undoFailed, undoUnknown, askUnknown, goalFailed
  case typeAgain(String?)
  case refused(String)

  public func text(for card: DecisionCard) -> String? {
    switch (self, card.content) {
    case (.changed, _):
      if case .other("stale") = card.status { return nil }
      guard card.isPending else { return "This was already answered, so your answer wasn’t used." }
      switch card.content {
      case .question: return "This question changed since you opened it. Read it again, then answer."
      case .timezone, .settingChange: return "This setting changed since you opened it. Read it again, then decide."
      case .skill: return "This skill draft changed since you opened it. Read it again, then decide."
      case .review(let ask) where ask.kind == .preference: return "This setting changed since you opened it. Read it again, then decide."
      case .credential: return "This request changed since you opened it. Read it again, then decide."
      case .narrow: return "This question changed since you opened it. Read it again, then answer."
      case .schedule, .scheduleChange: return "This schedule changed since you opened it. Read it again, then decide."
      case .setup: return "This setup changed since you opened it. Read it again, then answer."
      default: return text
      }
    default: return text
    }
  }

  public var isFailure: Bool {
    switch self {
    case .failed, .refused, .typeAgain, .goalFailed: true
    default: false
    }
  }

  var text: String {
    switch self {
    case .changed: "This approval changed since you opened it. Read it again, then decide."
    case .refused(let words): words
    case .unknown: "Couldn’t tell whether your answer went through."
    case .failed: "That didn’t go through. Nothing changed. Try again."
    case .expired: "This timed out before your answer arrived."
    case .undoFailed: "Couldn’t undo that. It is still allowed."
    case .undoUnknown: "Couldn’t tell whether the undo went through."
    case .askUnknown: "Couldn’t confirm the request. Retry it."
    case .goalFailed: "That didn’t go through. Try again."
    case .typeAgain(let words): "\(words ?? "That didn’t go through. Nothing was saved.") Enter it again."
    }
  }
}

public struct CardActivity: Equatable, Sendable {
  public enum Busy: Equatable, Sendable { case deciding(ApprovalAnswer), answering(CardAnswer), undoing, asking, goal(GoalAct) }
  public var busy: Busy?
  public var notice: CardNotice?
  public var askSent = false
  public var undone = false
  public var failedRevisionNote: String? = nil
}

@MainActor @Observable
public final class DecisionCardStore {
  public enum Phase: Equatable, Sendable { case idle, loading, loaded, failed }

  enum ReadResult { case loaded, failed, signedOut }
  private(set) var lastRead: ReadResult?
  public private(set) var readRevision = 0

  public let chatId: String
  public let records: TranscriptRecordStore
  public private(set) var cards: [DecisionCard] = []
  public private(set) var phase: Phase = .idle
  public private(set) var activity: [String: CardActivity] = [:]
  public private(set) var settledHere: [String: ApprovalAnswer] = [:]
  public private(set) var arrivals: Set<String> = []
  public private(set) var waiting: Set<String> = []
  public private(set) var setup: DecisionCard?
  public private(set) var setupResumed = false
  @ObservationIgnored private var seen: Set<String>?
  @ObservationIgnored private var settledSince: [String: Date] = [:]
  @ObservationIgnored private var drafts: [String: String] = [:]

  @ObservationIgnored private let profile: ConnectionProfile
  @ObservationIgnored private let cookie: String
  @ObservationIgnored private let client: CardsClient
  @ObservationIgnored private let answerer: ApprovalAnswerer
  @ObservationIgnored private let commands: CommandClient
  @ObservationIgnored private let isCurrent: @MainActor () -> Bool
  @ObservationIgnored private let isHeld: @MainActor () -> Bool
  @ObservationIgnored private let onSignedOut: @MainActor () -> Void
  @ObservationIgnored private var reading: Task<Bool, Never>?
  @ObservationIgnored private var readAgain = false
  @ObservationIgnored private var askOperations: [String: String] = [:]

  public init(chatId: String, profile: ConnectionProfile, cookie: String, notifications: NotificationsClient = NotificationsClient(),
              answerer: ApprovalAnswerer? = nil, commands: CommandClient = CommandClient(),
              isCurrent: @escaping @MainActor () -> Bool = { true }, isHeld: @escaping @MainActor () -> Bool = { false },
              onSignedOut: @escaping @MainActor () -> Void = {}) {
    self.chatId = chatId
    self.profile = profile
    self.cookie = cookie
    hidden = Set(UserDefaults.standard.stringArray(forKey: "hiddenCards." + profile.partition) ?? [])
    self.client = CardsClient(notifications: notifications)
    self.answerer = answerer ?? ApprovalAnswerer(client: notifications)
    self.commands = commands
    self.isCurrent = isCurrent
    self.isHeld = isHeld
    self.onSignedOut = onSignedOut
    records = TranscriptRecordStore(chatId: chatId, http: notifications.http, address: profile.address, cookie: cookie, isCurrent: isCurrent, isHeld: isHeld, onSignedOut: onSignedOut)
    records.refresh = { [weak self] in await self?.refresh() ?? false }
  }

  private var hidden: Set<String> = []
  private var hiddenKey: String { "hiddenCards." + profile.partition }

  public var pending: [DecisionCard] {
    let available = cards.filter { $0.isPending && settledHere[$0.id] == nil }
    return available.filter { !$0.isReadOnly } + available.filter { $0.isReadOnly && !hidden.contains($0.id) }
  }

  public func dismissReadOnly(_ card: DecisionCard) {
    guard card.isReadOnly, card.isPending else { return }
    let recent = (UserDefaults.standard.stringArray(forKey: hiddenKey) ?? []).filter { $0 != card.id } + [card.id]
    UserDefaults.standard.set(Array(recent.suffix(200)), forKey: hiddenKey)
    hidden.insert(card.id)
  }
  public func settleArrival(_ id: String) { arrivals.remove(id) }
  public func card(_ id: String) -> DecisionCard? { cards.first { $0.id == id } ?? (setup?.id == id ? setup : nil) }
  public func activity(for id: String) -> CardActivity { activity[id] ?? CardActivity() }
  public var held: Bool { isHeld() }

  public func showsSetup(personWrote: Bool) -> Bool {
    guard let setup, setup.isPending, settledHere[setup.id] == nil, case .setup(let ask) = setup.content, ask.editorChatId == chatId else { return false }
    return setupResumed || (!personWrote && pending.isEmpty)
  }

  public func slots(bot: String, zone: TimeZone, notBefore: Date?, personWrote: Bool = true) -> [CardSlot] {
    let live = pending.first
    return cardSlots(live: live, bot: bot, zone: zone, notBefore: notBefore) + (showsSetup(personWrote: personWrote) ? [CardSlot(id: SetupAsk.cardId, at: nil)] : [])
  }

  private func cardSlots(live: DecisionCard?, bot: String, zone: TimeZone, notBefore: Date?) -> [CardSlot] {
    cards.compactMap { card in
      if card.isPending {
        guard card.id == live?.id, settledHere[card.id] == nil else { return nil }
        return CardSlot(id: card.id, at: card.created)
      }
      guard card.record(bot: bot, zone: zone) != nil || activity[card.id]?.askSent == true || activity[card.id]?.failedRevisionNote != nil else { return nil }
      guard let at = card.created ?? settledSince[card.id] else { return card.source == .setting || card.source == .schedule ? nil : CardSlot(id: card.id, at: nil) }
      if let notBefore, at < notBefore { return nil }
      return CardSlot(id: card.id, at: at)
    }
  }

  @discardableResult public func refresh(force: Bool = false) async -> Bool {
    guard isCurrent() else { return false }
    if let reading {
      if force { readAgain = true }
      return await reading.value
    }
    if phase == .idle { phase = .loading }
    let task = Task { await readUntilCurrent() }
    reading = task
    return await task.value
  }

  private func readUntilCurrent() async -> Bool {
    defer { reading = nil; readRevision &+= 1 }
    var read = false
    repeat {
      readAgain = false
      switch await client.read(chatId: chatId, at: profile.address, cookie: cookie) {
      case .cards(let set):
        guard isCurrent() else { return false }
        if let found = set.records { records.apply(found) }
        apply(set)
        lastRead = .loaded
        read = true
      case .signedOut:
        lastRead = .signedOut
        onSignedOut()
        return false
      case .failed:
        lastRead = .failed
        if phase != .loaded { phase = .failed }
        read = false
      }
    } while readAgain
    return read
  }

  private func apply(_ set: DecisionCardSet) {
    let pendingIds = Set(set.cards.filter(\.isPending).map(\.id))
    if let known = seen { arrivals.formUnion(pendingIds.subtracting(known)) }
    for card in set.cards where card.created == nil && !card.isPending && seen?.contains(card.id) == true && settledSince[card.id] == nil {
      settledSince[card.id] = .now
    }
    seen = (seen ?? []).union(pendingIds)
    if set.cards != cards { cards = set.cards }
    if set.waiting != waiting { waiting = set.waiting }
    if set.setup != setup { setup = set.setup }
    settledHere = settledHere.filter { id, _ in cards.first { $0.id == id }?.isPending == true }
    phase = .loaded
  }

  public func entry(for card: DecisionCard) -> String { card.draftKey.flatMap { drafts[$0] } ?? card.initialEntry }

  public func keep(_ entry: String, for card: DecisionCard) {
    guard let key = card.draftKey else { return }
    drafts[key] = entry == card.initialEntry ? nil : entry
  }

  public func answer(_ card: DecisionCard, _ answer: CardAnswer, secret: SecretValues? = nil) async {
    let activity = activity(for: card.id)
    guard card.isPending, isCurrent(), !isHeld(), activity.busy == nil, activity.notice != .unknown, settledHere[card.id] == nil else {
      if secret != nil, card.isPending, activity.busy == nil, activity.notice != .unknown { update(card.id) { $0.notice = .typeAgain(nil) } }
      return
    }
    if let refusal = refusal(of: answer, to: card, secret: secret) {
      update(card.id) { $0.notice = refusal }
      await refresh(force: true)
      return
    }
    update(card.id) { $0.busy = .answering(answer); $0.notice = nil }
    let result = await answerer.answer(ask: card, answer, secret: secret, chatId: card.chatId ?? chatId, readChatId: chatId, profile: profile, cookie: cookie)
    let advanced = result.outcome == .settled && result.card?.isPending == true
    if result.outcome == .settled {
      if Self.clearsDraft(answer), let key = card.draftKey { drafts[key] = nil }
      if let now = result.card, let index = cards.firstIndex(where: { $0.id == card.id }) { cards[index] = now }
      if let now = result.card, now.id == setup?.id { setup = now }
    }
    finish(card.id, result.outcome, decision: advanced ? nil : answer.choice == .yes ? .allow : .deny, message: result.message, typeAgain: answer == .saveSecret)
    if result.outcome == .signedOut { return }
    await refresh(force: true)
  }

  public func applySettingChange(_ card: DecisionCard, appleHealth: AppleHealthStore? = nil, openSettings: ((String) -> Void)? = nil) async {
    guard case .settingChange(let ask) = card.content else { return }
    let currentActivity = activity(for: card.id)
    guard card.isPending, isCurrent(), !isHeld(), currentActivity.busy == nil, currentActivity.notice != .unknown, settledHere[card.id] == nil else { return }
    if ask.isAppleHealthEnable, let appleHealth, appleHealth.supportsDeviceHealthKit {
      update(card.id) { $0.busy = .answering(.applySettingChange); $0.notice = nil }
      let synced = await appleHealth.authorizeAndSync(fitnessFocus: ask.string("fitnessFocus"))
      guard isCurrent() else { return }
      guard synced else {
        finish(card.id, .failed, decision: nil, message: appleHealth.syncError ?? "Apple Health didn’t sync. Try again.")
        return
      }
      let result = await answerer.confirmSettingChange(card, chatId: card.chatId ?? chatId, readChatId: chatId, profile: profile, cookie: cookie)
      finish(card.id, result.outcome, decision: .allow, message: result.message)
      if result.outcome == .signedOut { return }
      await refresh(force: true)
      return
    }
    if ask.setting == "apple_health", ask.bool("enabled") == false { appleHealth?.stopSync() }
    await answer(card, .applySettingChange)
    if settledHere[card.id] == .allow || self.card(card.id)?.status == .answered {
      if ask.isOpenOnly, let section = ask.homeSection {
        openSettings?(section)
      } else if ask.isAppleHealthEnable {
        openSettings?("apple-health")
      }
    }
  }

  public func answer(_ card: DecisionCard, _ decision: ApprovalAnswer, edit: EmailEdit? = nil) async {
    guard card.isPending, !isHeld(), activity(for: card.id).busy == nil else { return }
    update(card.id) { $0.busy = .deciding(decision); $0.notice = nil }
    let outcome: ApprovalAnswerer.Outcome
    switch card.source {
    case .approval: outcome = await answerer.answer(approvalId: card.rawId, card: card.id, decision: decision, profile: profile, cookie: cookie)
    case .policy: outcome = await answerer.answer(policyCard: card, decision: decision, edit: edit, chatId: card.chatId ?? chatId, profile: profile, cookie: cookie)
    case .question, .setting, .schedule, .scheduleChange, .skill, .credential, .rule, .setup, .other: outcome = .failed
    }
    finish(card.id, outcome, decision: decision)
    if outcome == .signedOut { return }
    await refresh(force: true)
  }

  private static func clearsDraft(_ answer: CardAnswer) -> Bool {
    switch answer {
    case .back: false
    case .setup(let step): if case .answer = step { true } else { step == .skip }
    default: true
    }
  }

  @discardableResult public func resumeSetup() async -> Bool {
    if setup == nil || activity(for: SetupAsk.cardId).notice == .unknown {
      guard await refresh() else { return false }
      update(SetupAsk.cardId) { $0.notice = nil }
    }
    guard let card = setup, case .setup(let ask) = card.content, ask.isUnfinished, isCurrent(), !isHeld(),
          activity(for: card.id).busy == nil else { return false }
    if ask.isActive {
      setupResumed = true
      return true
    }
    update(card.id) { $0.busy = .answering(.setup(.resume)); $0.notice = nil }
    let result = await answerer.answer(ask: card, .setup(.resume), chatId: chatId, readChatId: chatId, profile: profile, cookie: cookie)
    if result.outcome == .settled, let now = result.card, now.id == setup?.id {
      setup = now
      setupResumed = true
    }
    finish(card.id, result.outcome, decision: nil, message: result.message)
    if result.outcome == .signedOut { return false }
    await refresh()
    return setupResumed
  }

  private func refusal(of answer: CardAnswer, to card: DecisionCard, secret: SecretValues?) -> CardNotice? {
    guard answer.isTrust || answer.isPolicy || card.isTrust else { return nil }
    guard let now = self.card(card.id), now.fingerprint == card.fingerprint, now.revision == card.revision, now.content == card.content else { return .changed }
    if answer.isTrust || card.isTrust, answer.choice == .yes, let deadline = card.deadline, deadline <= .now { return .expired }
    return card.accepts(answer, secret: secret) ? nil : .failed
  }

  public func act(_ act: GoalAct, on card: DecisionCard) async {
    guard case .plan(let plan) = card.content, let goal = plan.goal, isCurrent(), !isHeld(), activity(for: card.id).busy == nil else { return }
    guard activity(for: card.id).notice != .unknown else { return await checkAgain(card) }
    guard self.card(card.id)?.content == card.content else { return }
    update(card.id) { $0.busy = .goal(act); $0.notice = nil }
    let outcome = await answerer.act(act, on: goal, card: card, readChatId: chatId, profile: profile, cookie: cookie)
    update(card.id) {
      $0.busy = nil
      switch outcome {
      case .settled, .signedOut: break
      case .unknown: $0.notice = .unknown
      default: $0.notice = .goalFailed
      }
    }
    if outcome == .signedOut { onSignedOut(); return }
    if await refresh(force: true), outcome == .unknown { update(card.id) { $0.notice = nil } }
  }

  public func checkAgain(_ card: DecisionCard) async {
    guard activity(for: card.id).busy == nil else { return }
    guard await refresh(force: true) else { return }
    update(card.id) { $0.notice = nil }
  }

  public func undo(_ card: DecisionCard, bot: String, zone: TimeZone) async {
    guard let ids = card.record(bot: bot, zone: zone)?.undoCapabilityIds, !ids.isEmpty, !isHeld(), activity(for: card.id).busy == nil else { return }
    update(card.id) { $0.busy = .undoing; $0.notice = nil }
    let outcome = await answerer.undo(capabilityIds: ids, profile: profile, cookie: cookie)
    update(card.id) {
      $0.busy = nil
      switch outcome {
      case .settled: $0.undone = true
      case .signedOut: break
      case .unknown: $0.notice = .undoUnknown
      default: $0.notice = .undoFailed
      }
    }
    if outcome == .signedOut { onSignedOut(); return }
    await refresh(force: true)
  }

  public func clearNotice(_ cardId: String) {
    guard activity[cardId]?.notice != nil else { return }
    update(cardId) { $0.notice = nil }
  }

  public func dismissRevision(_ cardId: String) {
    askOperations[cardId] = nil
    update(cardId) {
      $0.failedRevisionNote = nil
      if $0.notice == .askUnknown { $0.notice = nil }
      if case .refused = $0.notice { $0.notice = nil }
    }
  }

  public func requestChange(_ card: DecisionCard, note: String) async {
    let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !isHeld(), activity(for: card.id).busy == nil else { return }
    update(card.id) { $0.busy = .asking; $0.notice = nil }
    if card.isPending, settledHere[card.id] == nil {
      let outcome: ApprovalAnswerer.Outcome = await answerer.answer(policyCard: card, decision: .deny, chatId: card.chatId ?? chatId, profile: profile, cookie: cookie)
      guard outcome == .settled else {
        finish(card.id, outcome, decision: .deny)
        if outcome != .signedOut { await refresh() }
        return
      }
      settledHere[card.id] = .deny
    }
    let operationId = askOperations[card.id] ?? CommandClient.newOperationId()
    askOperations[card.id] = operationId
    let text = "Please revise the email from approval card \(card.rawId). Do not send it. Show a new email card for review.\n\n\(trimmed)"
    let body = CommandClient.submitBody(operationId: operationId, text: text)
    let result = await commands.submit(profile.address, cookie: cookie, chatId: chatId, body: body)
    update(card.id) {
      $0.busy = nil
      switch result {
      case .accepted:
        $0.askSent = true
        $0.failedRevisionNote = nil
        askOperations[card.id] = nil
      case .refused(let message):
        $0.notice = .refused(message)
        $0.failedRevisionNote = trimmed
        askOperations[card.id] = nil
      case .signedOut:
        break
      default:
        $0.notice = .askUnknown
        $0.failedRevisionNote = trimmed
      }
    }
    if result == .signedOut { onSignedOut() }
    await refresh(force: true)
  }

  private func finish(_ id: String, _ outcome: ApprovalAnswerer.Outcome, decision: ApprovalAnswer?, message: String? = nil, typeAgain: Bool = false) {
    update(id) {
      $0.busy = nil
      switch outcome {
      case .settled: $0.notice = nil
      case .signedOut: break
      case .changed: $0.notice = .changed
      case .expired: $0.notice = .expired
      case .unknown: $0.notice = .unknown
      case .failed: $0.notice = typeAgain ? .typeAgain(message) : message.map(CardNotice.refused) ?? .failed
      }
    }
    if outcome == .settled, let decision { settledHere[id] = decision }
    if outcome == .signedOut { onSignedOut() }
  }

  private func update(_ id: String, _ change: (inout CardActivity) -> Void) {
    var value = activity[id] ?? CardActivity()
    change(&value)
    activity[id] = value
  }
}

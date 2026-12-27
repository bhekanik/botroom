import Foundation
import Observation

@MainActor @Observable
public final class BotComputerStore {
  public enum Work: Equatable, Sendable { case starting, acting, releasing, takingOver, handingBack, dismissing, cancelling(String), submitting, resetting, clearing }

  public struct Picture: Equatable, Sendable { public let jobId: String; public let data: Data }
  public struct ClearReceipt: Equatable, Sendable { public let cleared: Bool; public let message: String }

  public let botId: String
  public internal(set) var work: Work?
  public internal(set) var problem: String?
  public internal(set) var note: String?
  public internal(set) var notice: String?
  public internal(set) var shot: Picture?
  public internal(set) var receipt: ClearReceipt?
  public private(set) var still: Data?
  public private(set) var steps: [ComputerStep] = []
  public private(set) var events: [String: [JobEvent]] = [:]
  public private(set) var eventProblems: [String: String] = [:]
  public var value: ComputerSnapshot? { readback.value }
  public var fresh: Bool { readback.fresh }
  public var busy: Bool { readback.busy }
  public var readError: String? { readback.error }
  public var clearUnfinished: Bool { clearOperation != nil && receipt?.cleared != true }

  nonisolated static let unreadable = "Couldn’t load this bot’s computer. Check again."
  static let unconfirmed = "Couldn’t confirm it. Check the computer before trying again."
  static let unconfirmedInput = "Couldn’t confirm it. Look at the screen before you try again."
  static let unconfirmedReset = "Couldn’t confirm the clean start. Try again."
  static let noChat = "Could not open this chat. Try again."
  nonisolated static let stepCount = 6

  let access: PanelAccess
  let chatId: @MainActor (String) -> String?
  let openChat: @MainActor (String) async -> String?
  let isCurrent: @MainActor () -> Bool
  let onSignedOut: @MainActor () -> Void
  let readback: PreferenceReadback<ComputerSnapshot>
  var acquiring: (chat: String, requestId: String)?
  var clearOperation: String?
  private(set) var generation = 0
  private var watchers = 0
  private var firstShot: String?
  private var stillVersion: Int?
  private var stillAt: ContinuousClock.Instant?
  private var eventsAt: ContinuousClock.Instant?
  private var stepsAt: ContinuousClock.Instant?

  init(botId: String, access: PanelAccess, chatId: @escaping @MainActor (String) -> String?, openChat: @escaping @MainActor (String) async -> String?,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId; self.access = access; self.chatId = chatId; self.openChat = openChat
    self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
    readback = PreferenceReadback(unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      let chat = await chatId(botId)
      return await access.read(PanelAccess.workspace(chat), unreadable: Self.unreadable) { ComputerSnapshot.decode($0, botId: botId, chatId: chat) }
    }
  }

  func suspend() {
    readback.suspend(); generation &+= 1
    work = nil; problem = nil; note = nil; notice = nil; shot = nil; still = nil; steps = []; events = [:]; eventProblems = [:]
    firstShot = nil; stillVersion = nil; stillAt = nil; eventsAt = nil; stepsAt = nil
  }

  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate() } }

  public func refresh() async { await readback.refresh() }
  public func clearProblem() { problem = nil }
  public func dismissNotice() { notice = nil }

  public func watch() async {
    if watchers == 0 { problem = nil; note = nil; notice = nil; stillVersion = nil; eventsAt = nil; stepsAt = nil }
    watchers += 1
    defer { watchers -= 1 }
    await readback.refresh()
    while !Task.isCancelled {
      await look()
      try? await Task.sleep(for: .milliseconds(500))
    }
  }

  func look(now: ContinuousClock.Instant = .now) async {
    guard isCurrent(), let value else { return }
    forgetEndedWork(value)
    await readStill(value, now)
    await readSteps(value, now)
    await readEvents(value, now)
    await firstLook(value)
  }

  public func loadEvents(_ jobId: String) async { await readEvents(of: jobId) }

  private func forgetEndedWork(_ value: ComputerSnapshot) {
    if let shot, value.cloud?.controlled?.id != shot.jobId { self.shot = nil }
    if let held = acquiring, held.chat != value.chatId
      || (value.cloud?.mine == nil && value.cloud?.jobs.contains { $0.requestId == held.requestId && !$0.isActive } == true) { acquiring = nil }
  }

  private func readStill(_ value: ComputerSnapshot, _ now: ContinuousClock.Instant) async {
    guard let version = value.cloud?.picture?.version else { still = nil; stillVersion = nil; return }
    guard version != stillVersion, stillAt.map({ now - $0 >= .seconds(1) }) ?? true else { return }
    stillVersion = version; stillAt = now
    let started = generation
    let reply = await access.image("\(BotPaths.bot(botId))/computer/still")
    guard started == generation, isCurrent() else { return }
    switch reply {
    case .image(let data): still = data
    case .signedOut: onSignedOut()
    case .none, .failed: break
    }
  }

  private func readSteps(_ value: ComputerSnapshot, _ now: ContinuousClock.Instant) async {
    guard value.mine, value.cloud != nil else { steps = []; return }
    guard stepsAt.map({ now - $0 >= .seconds(5) }) ?? true else { return }
    stepsAt = now
    let started = generation
    let reply = await access.read("\(BotPaths.bot(botId))/computer/actions?limit=\(Self.stepCount)", unreadable: Self.unreadable, decode: ComputerStep.decode)
    guard started == generation, isCurrent() else { return }
    switch reply {
    case .value(let rows): steps = rows
    case .signedOut: onSignedOut()
    case .failed: break
    }
  }

  private func readEvents(_ value: ComputerSnapshot, _ now: ContinuousClock.Instant) async {
    guard !value.active.isEmpty, eventsAt.map({ now - $0 >= .milliseconds(1500) }) ?? true else { return }
    eventsAt = now
    for job in value.active { await readEvents(of: job.id) }
  }

  private func readEvents(of jobId: String) async {
    let started = generation
    let after = events[jobId]?.map(\.id).max() ?? 0
    let reply = await access.read("/api/v1/jobs/\(CommandClient.part(jobId))/events?after=\(after)", unreadable: "Progress unavailable.", decode: JobEvent.decode)
    guard started == generation, isCurrent() else { return }
    switch reply {
    case .value(let next):
      events[jobId] = Array(((events[jobId] ?? []) + next.filter { $0.id > after }).suffix(200))
      eventProblems[jobId] = nil
    case .signedOut: onSignedOut()
    case .failed(let message): eventProblems[jobId] = message
    }
  }

  private func firstLook(_ value: ComputerSnapshot) async {
    guard let job = value.cloud?.controlled, !job.view, job.id != firstShot, work == nil else { return }
    firstShot = job.id
    if shot?.jobId != job.id { await screenshot(job) }
  }
}

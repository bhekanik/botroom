import BotroomContract
import Foundation
import Observation

public struct HeartbeatSnapshot: Equatable, Sendable {
  public let heartbeat: BotHeartbeat
  public let runs: [HeartbeatRun]
  public let upcomingWakes: [UpcomingWake]
  public let activeWatches: [ActiveWatch]
  public let zone: TimeZone
  let audit: PreferenceAudit

  public var rhythmChange: PreferenceAuditRow? {
    guard let row = audit.lastChange(of: "heartbeat:\(heartbeat.botId)"), row.id == heartbeat.siblingChangeId else { return nil }
    return row
  }
}

@MainActor @Observable
public final class BotHeartbeatStore {
  public enum Action: Equatable, Sendable { case pause, run, quiet, undo }

  public let botId: String
  public private(set) var pending: Action?
  public private(set) var problem: String?
  public var value: HeartbeatSnapshot? { readback.value }
  public var fresh: Bool { readback.fresh }
  public var busy: Bool { readback.busy }
  public var canChange: Bool { readback.canChange && pending == nil }
  public var readError: String? { readback.error }

  nonisolated static let unreadable = "Couldn’t load this bot’s heartbeat. Check again."
  static let unconfirmed = "Couldn’t confirm the change. Check again before trying again."

  private let access: PanelAccess
  private let isCurrent: @MainActor () -> Bool
  private let readback: PreferenceReadback<HeartbeatSnapshot>
  private var generation = 0
  private var watchers = 0

  init(botId: String, access: PanelAccess, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId; self.access = access; self.isCurrent = isCurrent
    readback = PreferenceReadback(unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await Self.read(botId: botId, access: access)
    }
  }

  func suspend() {
    readback.suspend(); generation &+= 1
    pending = nil; problem = nil
  }

  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate() } }

  public func refresh() async {
    problem = nil
    await readback.refresh()
  }

  public func watch() async {
    if watchers == 0 { problem = nil }
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  @discardableResult public func setPaused(_ paused: Bool) async -> ChangeOutcome {
    guard let request = PreferenceRequest.json("\(Self.root(botId))/pause", Components.Schemas.BotHeartbeatPause(paused: paused)) else { return .dropped }
    return await change(.pause, request, decode: PanelAccess.accepted, already: { $0.heartbeat.isPaused == paused }) { $0.heartbeat.isPaused == paused }.0
  }

  @discardableResult public func setQuietWindows(_ windows: [QuietWindow], replacing expected: [QuietWindow]) async -> ChangeOutcome {
    struct Body: Encodable, Sendable {
      let quietWindows: [QuietWindow]
      let expectedQuietWindows: [QuietWindow]
    }
    guard let request = PreferenceRequest.json("\(Self.root(botId))/quiet-hours", Body(quietWindows: windows, expectedQuietWindows: expected)) else { return .dropped }
    return await change(.quiet, request, decode: PanelAccess.accepted, already: { $0.heartbeat.quietWindows == windows }) { $0.heartbeat.quietWindows == windows }.0
  }

  @discardableResult public func runNow() async -> ChangeOutcome {
    let known = Set(value?.runs.map(\.id) ?? [])
    let (outcome, receipt) = await change(.run, .service("\(Self.root(botId))/run", timeout: 120), decode: ServiceEnvelope<HeartbeatRunReceipt>.decode) { now in
      now.runs.contains { !known.contains($0.id) && $0.trigger == "manual" }
    }
    guard outcome == .done, let refusal = receipt?.refusal else { return outcome }
    problem = refusal
    return .refused(refusal)
  }

  @discardableResult public func undoRhythm() async -> ChangeOutcome {
    guard let row = value?.rhythmChange,
          let request = PreferenceRequest.json("/api/v1/preferences/undo", Components.Schemas.PreferenceUndo(botId: botId, expectedRevision: row.id, id: row.id)) else { return .dropped }
    return await change(.undo, request, decode: PanelAccess.accepted) { $0.audit.wasUndone(row) }.0
  }

  private func change<Receipt: Sendable>(_ action: Action, _ request: PreferenceRequest, decode: @escaping @Sendable (Data) -> Receipt?,
                                         already: (HeartbeatSnapshot) -> Bool = { _ in false },
                                         landed: @escaping (HeartbeatSnapshot) -> Bool) async -> (ChangeOutcome, Receipt?) {
    guard pending == nil else { return (.dropped, nil) }
    let started = generation
    pending = action; problem = nil
    defer { if started == generation { pending = nil } }
    let ready = await readback.ready()
    guard started == generation, isCurrent() else { return (.dropped, nil) }
    guard ready, let before = value else { return (refuse(readback.error ?? PreferenceRequest.unreachable), nil) }
    if already(before) { return (.done, nil) }
    let botId = botId, access = access
    let result = await readback.change(unconfirmed: Self.unconfirmed, send: {
      await access.change(request, unreadable: Self.unconfirmed, decode: decode)
    }, landed: {
      switch await Self.read(botId: botId, access: access) {
      case .value(let now): landed(now)
      case .signedOut, .failed: nil
      }
    })
    guard started == generation else { return (.dropped, nil) }
    if case .refused(let message) = result.0 { problem = message }
    return result
  }

  private func refuse(_ message: String) -> ChangeOutcome {
    problem = message
    return .refused(message)
  }

  private nonisolated static func root(_ botId: String) -> String { "/api/v1/bots/\(CommandClient.part(botId))/heartbeat" }

  private nonisolated static func read(botId: String, access: PanelAccess) async -> PreferenceReply<HeartbeatSnapshot> {
    async let details = access.read(root(botId), unreadable: unreadable, decode: ServiceEnvelope<HeartbeatDetails>.decode)
    async let workspace = access.read(PanelAccess.workspace(nil), unreadable: unreadable, decode: Reading.decode)
    let (first, second) = await (details, workspace)
    if case .signedOut = first { return .signedOut }
    if case .signedOut = second { return .signedOut }
    if case .failed(let message) = first { return .failed(message) }
    if case .failed(let message) = second { return .failed(message) }
    guard case .value(let held) = first, case .value(let around) = second else { return .failed(unreadable) }
    return .value(HeartbeatSnapshot(
      heartbeat: held.heartbeat,
      runs: held.recentRuns,
      upcomingWakes: held.upcomingWakes ?? [],
      activeWatches: held.activeWatches ?? [],
      zone: around.zone,
      audit: around.audit
    ))
  }

  private struct Reading: Sendable {
    let audit: PreferenceAudit
    let zone: TimeZone

    static func decode(_ body: Data) -> Reading? {
      guard let data = PanelAccess.data(body) else { return nil }
      let audit = PreferenceAudit(data)
      return Reading(audit: audit, zone: audit.timezone.flatMap(TimeZone.init(identifier:)) ?? .current)
    }
  }
}

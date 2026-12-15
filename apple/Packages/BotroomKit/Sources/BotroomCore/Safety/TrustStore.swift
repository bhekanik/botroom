import Foundation
import Observation

public enum TrustTarget: Hashable, Sendable { case add, capability(String), standing(String) }

public enum TrustChange: Equatable, Sendable {
  case revoke(Capability)
  case undo(String)
  case grant(CapabilityDraft, sent: Int?)
}

extension TrustChange: SettingsChange {
  public var target: TrustTarget {
    switch self {
    case .revoke(let capability): .capability(capability.id)
    case .undo(let id): .standing(id)
    case .grant: .add
    }
  }

  func sameAs(_ other: TrustChange) -> Bool {
    if case .grant(let draft, _) = self, case .grant(let wanted, _) = other { return draft == wanted }
    return self == other
  }

  func landed(in value: TrustLedger, since before: TrustLedger) -> Bool {
    switch self {
    case .revoke(let capability): return !value.capabilities.contains { $0.id == capability.id }
    case .undo(let id): return value.undoable[id] == false
    case .grant(let draft, let sent):
      guard let grant = draft.grant()?.ending(sent) else { return false }
      let held = Set(before.capabilities.map(\.id))
      return value.capabilities.contains { !held.contains($0.id) && grant.made($0) }
    }
  }
}

extension CapabilityGrant {
  func ending(_ expiresAt: Int?) -> CapabilityGrant {
    CapabilityGrant(botId: botId, sink: sink, hosts: hosts, recipients: recipients, methods: methods, dataClass: dataClass, expiresAt: expiresAt)
  }
}

@MainActor @Observable
public final class TrustStore {
  public private(set) var notice: String?
  public var value: TrustLedger? { changes.value }
  public var pending: TrustChange? { changes.pending }
  public var settledLate: TrustChange? { changes.settledLate }
  public var busy: Bool { changes.busy }
  public var canChange: Bool { changes.canChange }
  public var canPress: Bool { canChange || (busy && pending == nil) }
  public var problem: String? { changes.problem?.message }
  public var problemTarget: TrustTarget? { changes.problem?.target }

  private let changes: SettingsChanges<TrustChange>
  private var watchers = 0
  private var visit = 0
  nonisolated static let unreadable = "Couldn’t load what is allowed."
  static let unconfirmed = "Couldn’t confirm your change. Check again before changing what is allowed."

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    changes = SettingsChanges(address: address, cookie: cookie, http: http, unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      async let ledger = PreferenceRequest(path: "/api/v1/trust").reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: TrustLedger.decode)
      async let computers = PreferenceRequest(path: "/api/v1/trust/computers").reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: TrustLedger.computers)
      switch (await ledger, await computers) {
      case (.value(let ledger), .value(let computers)): return .value(ledger.with(computers))
      case (let ledger, _): return ledger
      }
    }
  }

  func suspend() { changes.suspend(); visit &+= 1; notice = nil }
  func activate() { changes.activate() }
  func invalidate() async { if watchers > 0 { await changes.invalidate() } }

  public func watch() async {
    if watchers == 0 { notice = nil }
    watchers += 1
    visit &+= 1
    let started = visit
    defer {
      watchers -= 1
      if visit == started { notice = nil }
    }
    Task { await changes.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func refresh() async { changes.clearProblem(); await changes.refresh() }
  public func dismissNotice() { notice = nil }
  public func abandon(_ target: TrustTarget) { changes.abandon(target) }
  public func problem(for target: TrustTarget) -> String? { problemTarget == target ? problem : nil }

  public func acknowledgeSettled() {
    if case .revoke(let capability) = changes.settledLate { notice = capability.revoked }
    changes.forgetUnsettled()
  }

  @discardableResult public func revoke(_ capability: Capability) async -> ChangeOutcome {
    let path = "/api/v1/trust/capabilities/\(PreferenceRequest.part(capability.id))/revoke"
    let outcome = await send(.revoke(capability), .json(path, [String: String]()), Self.accepted)
    if outcome == .done { notice = capability.revoked }
    return outcome
  }

  @discardableResult public func undo(_ actionId: String) async -> ChangeOutcome {
    await send(.undo(actionId), .json("/api/v1/standing-actions/\(PreferenceRequest.part(actionId))/undo", [String: String]()), Self.accepted)
  }

  @discardableResult public func grant(_ draft: CapabilityDraft, names: SafetyWorkspace?, now: Date = .now) async -> ChangeOutcome {
    guard let grant = draft.grant(now: now) else {
      changes.report(draft.problem ?? "", on: .add)
      return .refused(draft.problem ?? "")
    }
    let held = Set((value?.capabilities ?? []).map(\.id))
    var made: Capability?
    let outcome = await send(.grant(draft, sent: grant.expiresAt), .json("/api/v1/trust/capabilities", grant), TrustLedger.madeCapability) { made = $0 }
    guard outcome == .done, let made, held.contains(made.id) || !grant.made(made) else { return outcome }
    let words = "\(names?.name(of: made.botId) ?? "This bot") already has this grant. \(made.lasts { $0.formatted(.dateTime.day().month(.abbreviated).year()) }). Nothing changed."
    changes.report(words, on: .add)
    return .refused(words)
  }

  private func send<Receipt: Sendable>(_ change: TrustChange, _ request: PreferenceRequest?, _ decode: @escaping @Sendable (Data) -> Receipt?,
                                       received: (Receipt) -> Void = { _ in }) async -> ChangeOutcome {
    await changes.settle()
    if !changes.fresh {
      await changes.refresh()
      if let late = changes.settledLate, late.sameAs(change) { changes.forgetUnsettled(); return .done }
    }
    guard canChange else { return .refused(problem ?? PreferenceRequest.unreachable) }
    guard let request else { return .dropped }
    notice = nil
    let saved = await changes.save(change, request: request, unreadable: Self.unreadable, decode: decode) { received($0); return nil }
    if saved { return .done }
    return problem(for: change.target).map { .refused($0) } ?? .dropped
  }

  private nonisolated static func accepted(_ body: Data) -> Bool? { true }
}

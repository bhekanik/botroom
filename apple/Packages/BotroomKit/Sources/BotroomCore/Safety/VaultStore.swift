import Foundation
import Observation

public enum VaultTarget: Hashable, Sendable { case add, secret(String) }

public enum VaultChange: Equatable, Sendable {
  case add(name: String, label: String)
  case replace(VaultSecret)
  case use(VaultSecret, SecretUse)
  case delete(VaultSecret)
}

extension VaultChange: SettingsChange {
  public var target: VaultTarget {
    switch self {
    case .add: .add
    case .replace(let secret), .use(let secret, _), .delete(let secret): .secret(secret.name)
    }
  }

  func landed(in value: VaultSnapshot, since before: VaultSnapshot) -> Bool {
    switch self {
    case .add(let name, let label): return before.secret(name) == nil && value.secret(name)?.label == label
    case .replace(let secret): return value.lastReplaced(secret.name) > before.lastReplaced(secret.name)
    case .use(let secret, let use):
      guard let now = value.secret(secret.name) else { return false }
      return Set(now.botIds) == use.botIds && now.allBots == use.allBots && Set(now.hosts) == Set(use.hostList) && Set(now.programs) == Set(use.programList)
    case .delete(let secret): return value.secret(secret.name) == nil
    }
  }
}

@MainActor @Observable
public final class VaultStore {
  public var value: VaultSnapshot? { changes.value }
  public var pending: VaultChange? { changes.pending }
  public var settledLate: VaultChange? { changes.settledLate }
  public var busy: Bool { changes.busy }
  public var canChange: Bool { changes.canChange }
  public var canPress: Bool { canChange || (busy && pending == nil) }
  public var problem: String? { changes.problem?.message }
  public var problemTarget: VaultTarget? { changes.problem?.target }

  private let changes: SettingsChanges<VaultChange>
  private var watchers = 0
  nonisolated static let unreadable = "Couldn’t load your secrets."
  static let unreadableSave = "Could not read Botroom's response. Check again."
  static let unconfirmed = "Couldn’t confirm your change. Check again before changing your secrets."
  static let moved = "This secret changed since you opened it. Read it again, then decide."
  static let typeAgain = "Enter the value again."

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    changes = SettingsChanges(address: address, cookie: cookie, http: http, unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await PreferenceRequest(path: "/api/v1/vault").reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: VaultSnapshot.decode)
    }
  }

  func suspend() { changes.suspend() }
  func activate() { changes.activate() }
  func invalidate() async { if watchers > 0 { await changes.invalidate() } }

  public func watch() async {
    watchers += 1
    defer { watchers -= 1 }
    Task { await changes.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func refresh() async { changes.clearProblem(); await changes.refresh() }
  public func acknowledgeSettled() { changes.forgetUnsettled() }
  public func abandon(_ target: VaultTarget) { changes.abandon(target) }
  public func problem(for target: VaultTarget) -> String? { problemTarget == target ? problem : nil }

  @discardableResult public func add(_ draft: SecretDraft, values: SecretValues) async -> ChangeOutcome {
    struct Field: Encodable { let name: String; let label: String; let secret: Bool }
    struct Body: Encodable { let name: String; let label: String; let purpose: String; let use: Use; let botIds: [String]; let allBots: Bool; let fields: [Field]?; let values: [String: String] }
    guard draft.isComplete, draft.fields.allSatisfy({ values.fields[$0.name]?.isEmpty == false }) else { return .dropped }
    let body = Body(name: draft.name, label: draft.title, purpose: draft.purpose.trimmingCharacters(in: .whitespacesAndNewlines), use: Use(draft.use), botIds: draft.use.botIds.sorted(),
                    allBots: draft.use.allBots, fields: draft.kind == .key ? nil : draft.fields.map { Field(name: $0.name, label: $0.label, secret: $0.secret) }, values: values.fields)
    return await send(.add(name: draft.name, label: draft.title), .json("/api/v1/vault/secrets", body), typed: true)
  }

  @discardableResult public func replace(_ secret: VaultSecret, values: SecretValues) async -> ChangeOutcome {
    guard secret.fields.allSatisfy({ values.fields[$0.name]?.isEmpty == false }) else { return .dropped }
    guard let refusal = await readAgain(secret) else {
      return await send(.replace(secret), .json(path(secret, "replace"), ["values": values.fields]), typed: true)
    }
    return refusal
  }

  @discardableResult public func set(_ use: SecretUse, for secret: VaultSecret) async -> ChangeOutcome {
    struct Body: Encodable { let botIds: [String]; let allBots: Bool; let use: Use }
    if let problem = use.problem { return refuse(problem, .secret(secret.name)) }
    if let refusal = await readAgain(secret) { return refusal }
    return await send(.use(secret, use), .json(path(secret, "update"), Body(botIds: use.botIds.sorted(), allBots: use.allBots, use: Use(use))))
  }

  @discardableResult public func delete(_ secret: VaultSecret) async -> ChangeOutcome {
    await changes.settle()
    if !changes.fresh {
      await changes.refresh()
      if changes.settledLate == .delete(secret) { changes.forgetUnsettled(); return .done }
    }
    return await send(.delete(secret), .json(path(secret, "delete"), [String: String]()))
  }

  private struct Use: Encodable {
    let hosts: [String]
    let commands: [String]
    init(_ use: SecretUse) { hosts = use.hostList; commands = use.programList }
  }

  private func path(_ secret: VaultSecret, _ action: String) -> String { "/api/v1/vault/secrets/\(PreferenceRequest.part(secret.name))/\(action)" }

  private func readAgain(_ secret: VaultSecret) async -> ChangeOutcome? {
    await changes.settle()
    await refresh()
    await changes.settle()
    guard canChange else { return .refused(problem ?? PreferenceRequest.unreachable) }
    return value?.secret(secret.name)?.sameScope(secret) == true ? nil : refuse(Self.moved, .secret(secret.name))
  }

  private func refuse(_ words: String, _ target: VaultTarget) -> ChangeOutcome {
    changes.report(words, on: target)
    return .refused(words)
  }

  private func send(_ change: VaultChange, _ request: PreferenceRequest?, typed: Bool = false) async -> ChangeOutcome {
    await changes.settle()
    guard canChange else { return .refused(problem ?? PreferenceRequest.unreachable) }
    guard let request else { return .dropped }
    if await changes.save(change, request: request, unreadable: Self.unreadableSave, decode: VaultSnapshot.decode, adopt: { $0 }) { return .done }
    guard let words = problem(for: change.target) else { return .dropped }
    return typed && canChange ? refuse("\(words) \(Self.typeAgain)", change.target) : .refused(words)
  }
}

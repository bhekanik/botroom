import BotroomContract
import Foundation
import Observation

public enum PolicyTarget: Hashable, Sendable { case review, rule(String?), file(FileGrant) }

public enum PolicyChange: Equatable, Sendable {
  case review(Bool)
  case save(RuleDraft, id: String?, fields: [String])
  case remove(PolicyRule)
  case revokeFile(FileGrant)
}

extension PolicyChange: SettingsChange {
  public var target: PolicyTarget {
    switch self {
    case .review: .review
    case .save(_, let id, _): .rule(id)
    case .remove(let rule): .rule(rule.id)
    case .revokeFile(let grant): .file(grant)
    }
  }

  func landed(in value: SafetyWorkspace, since before: SafetyWorkspace) -> Bool {
    switch self {
    case .review(let on): return value.policy?.autoReview == on
    case .save(let draft, let id, let fields):
      guard let now = value.policy, let old = before.policy, now.revision > old.revision else { return false }
      let wire = draft.wire(fields)
      return now.rules.contains { rule in (id.map { $0 == rule.id } ?? !old.rules.contains { $0.id == rule.id }) && wire.saved(rule) }
    case .remove(let rule): return value.policy.map { !$0.rules.contains { $0.id == rule.id } } ?? false
    case .revokeFile(let grant): return !value.fileGrants.contains(grant)
    }
  }
}

public struct RuleVerdict: Equatable, Sendable {
  public let words: String
  public let detail: String
}

@MainActor @Observable
public final class PolicyStore {
  public private(set) var testing = false
  public private(set) var savedRevision: Int?
  public private(set) var savedRuleId: String?
  public var value: SafetyWorkspace? { changes.value }
  public var pending: PolicyChange? { changes.pending }
  public var settledLate: PolicyChange? { changes.settledLate }
  public var busy: Bool { changes.busy }
  public var fresh: Bool { changes.fresh }
  public var canChange: Bool { changes.canChange }
  public var canPress: Bool { canChange || (busy && pending == nil) }
  public var problem: String? { changes.problem?.message }
  public var problemTarget: PolicyTarget? { changes.problem?.target }
  public var reviewOn: Bool { if case .review(let on) = pending { on } else { value?.policy?.autoReview ?? true } }

  private let changes: SettingsChanges<PolicyChange>
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var watchers = 0
  private var visit = 0
  nonisolated static let unreadable = "Could not read Botroom's response. Check again."
  static let unconfirmed = "Couldn’t confirm your change. Check again before changing Safety."

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address; self.cookie = cookie; self.http = http
    self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
    changes = SettingsChanges(address: address, cookie: cookie, http: http, unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await SafetyWorkspace.reply(http, address: address, cookie: cookie)
    }
  }

  func suspend() { changes.suspend(); visit &+= 1; testing = false; savedRevision = nil; savedRuleId = nil }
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
  public func abandon(_ target: PolicyTarget) { changes.abandon(target) }
  public func problem(for target: PolicyTarget) -> String? { problemTarget == target ? problem : nil }

  @discardableResult public func set(_ change: PolicyChange, revision: Int) async -> ChangeOutcome {
    savedRevision = nil
    savedRuleId = nil
    await changes.settle()
    if !fresh {
      let beforeIds = Set((changes.unsettledBefore?.policy?.rules ?? value?.policy?.rules ?? []).map(\.id))
      await changes.refresh()
      if changes.settledLate == change {
        changes.forgetUnsettled()
        savedRevision = value?.policy?.revision
        resolveSavedRuleId(for: change, beforeIds: beforeIds)
        return .done
      }
    }
    guard canChange else { return .refused(problem ?? PreferenceRequest.unreachable) }
    guard let request = request(change, revision: revision) else { return .dropped }
    let beforeIds = Set((value?.policy?.rules ?? []).map(\.id))
    let saved: Bool
    if case .revokeFile = change {
      saved = await changes.save(change, request: request, unreadable: Self.unreadable, decode: Self.accepted) { _ in nil }
    } else {
      saved = await changes.save(change, request: request, unreadable: Self.unreadable, decode: PolicySnapshot.decode) {
        savedRevision = $0.revision
        savedRuleId = $0.savedRuleId
        return nil
      }
    }
    if saved {
      resolveSavedRuleId(for: change, beforeIds: beforeIds)
      return .done
    }
    return problem(for: change.target).map { .refused($0) } ?? .dropped
  }

  private func resolveSavedRuleId(for change: PolicyChange, beforeIds: Set<String>) {
    guard case .save(let draft, let id, let fields) = change, savedRuleId == nil else { return }
    if let id {
      savedRuleId = id
    } else if let now = value?.policy?.rules {
      let wire = draft.wire(fields)
      savedRuleId = now.first { !beforeIds.contains($0.id) && wire.saved($0) }?.id
    }
  }

  public func test(_ draft: RuleDraft, fields: [String]) async -> Result<RuleVerdict, RuleTestFailure> {
    struct Body: Encodable { let botId: String; let effect: RuleWire.Effect }
    guard let target = draft.botId.isEmpty ? value?.bots.first?.id : draft.botId else { return .failure(.init(words: "Make a bot first; rules are tested against one.")) }
    guard !testing, isCurrent(), let request = PreferenceRequest.json("/api/v1/policy/test", Body(botId: target, effect: draft.wire(fields).effect)) else { return .failure(.init(words: nil)) }
    let started = visit
    testing = true
    defer { if visit == started { testing = false } }
    let reply = await request.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: Self.verdict)
    guard visit == started, isCurrent() else { return .failure(.init(words: nil)) }
    switch reply {
    case .value(let verdict): return .success(verdict)
    case .signedOut: onSignedOut(); return .failure(.init(words: nil))
    case .failed(let message): return .failure(.init(words: message))
    }
  }

  private func request(_ change: PolicyChange, revision: Int) -> PreferenceRequest? {
    struct Save: Encodable { let rule: RuleWire; let id: String?; let expectedRevision: Int }
    switch change {
    case .review(let on): return .json("/api/v1/policy/auto-review", Components.Schemas.PolicyAutoReview(enabled: on, expectedRevision: revision))
    case .save(let draft, let id, let fields): return .json("/api/v1/policy/rules", Save(rule: draft.wire(fields), id: id, expectedRevision: revision))
    case .remove(let rule): return .json("/api/v1/policy/rules/\(PreferenceRequest.part(rule.id))/revoke", Components.Schemas.PolicyRuleRevoke(expectedRevision: revision))
    case .revokeFile(let grant):
      return .json("/api/v1/computers/\(PreferenceRequest.part(grant.workerId))/access-grants/revoke",
                   Components.Schemas.AccessGrantRevoke(action: grant.action, botId: grant.botId, expectedRevision: revision, workspaceId: grant.workspaceId))
    }
  }

  private nonisolated static func accepted(_ body: Data) -> Bool? { true }

  private nonisolated static func verdict(_ body: Data) -> RuleVerdict? {
    let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
    guard let row = root?["data"] as? [String: Any], let decision = JSON.string(row["decision"]), let reason = row["reason"] as? String, let revision = JSON.count(row["revision"]) else { return nil }
    return RuleVerdict(words: "\(RuleWords.decision(decision)): \(reason)".trimmingCharacters(in: .whitespaces),
                       detail: "Winning rule: \(JSON.string(row["ruleId"]) ?? "default")\nPolicy revision: \(revision)")
  }
}

public struct RuleTestFailure: Error, Equatable, Sendable {
  public let words: String?
}

import Foundation
import Observation

@MainActor @Observable
public final class ModelsStore {
  public private(set) var pending: ModelsChange?
  public private(set) var undo: ModelsUndo?
  public private(set) var errorTarget: ModelsTarget?
  private var refusal: String?
  public var value: ModelsSnapshot? { readback.value }
  public var busy: Bool { readback.busy }
  public var fresh: Bool { readback.fresh }
  public var canChange: Bool { readback.canChange }
  public var error: String? { refusal ?? readback.error }

  private let readback: PreferenceReadback<ModelsSnapshot>
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  var didChangeChat: @MainActor () -> Void = {}
  private var watchers = 0
  private var changes = 0

  init(address: BotroomAddress, cookie: String, http: any HTTPClient,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address; self.cookie = cookie; self.http = http
    readback = PreferenceReadback(unconfirmed: "Could not confirm your change. Check again before changing models.",
                                  isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await PreferenceRequest(path: "/api/v1/workspace?transcript=none")
        .reply(http, address: address, cookie: cookie, unreadable: "Could not read your models. Check again.", decode: ModelsSnapshot.decode)
    }
  }

  func suspend() { readback.suspend(); changes &+= 1; pending = nil; undo = nil }

  func activate() { readback.activate() }

  func invalidate() async {
    if watchers > 0 { await readback.invalidate() }
  }

  public func refresh() async {
    refusal = nil; errorTarget = nil
    await readback.refresh()
  }

  public func watch() async {
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func error(for target: ModelsTarget) -> String? { errorTarget == target ? error : nil }

  public func selection(_ target: ModelsTarget) -> ModelRef? {
    if let pending, pending.target == target {
      switch pending {
      case .newBot(let ref), .background(_, let ref), .chat(_, _, let ref): return ref
      case .fallback, .sameModel, .picker: return nil
      }
    }
    switch target {
    case .newBot: return value?.newBot?.chosen
    case .background(let job): return value?.background[job]?.chosen
    case .chat(let id): return value?.chats[id]?.override
    case .fallback, .sameModel, .picker: return nil
    }
  }

  public var triesSameModel: Bool {
    if case .sameModel(let on) = pending { on } else { value?.fallback?.sameModel?.enabled ?? false }
  }

  public var fallbackModels: [ModelsSnapshot.FallbackModel] {
    let saved = value?.fallback?.models ?? []
    guard case .fallback(let refs, _) = pending else { return saved }
    return refs.map { ref in
      saved.first { $0.id == ref }
        ?? .init(id: ref, name: value?.name(of: ref) ?? ref.model, payPerUse: ref.provider == "openrouter", available: true)
    }
  }

  @discardableResult public func set(_ change: ModelsChange) async -> Bool {
    guard canChange, let value, !change.matches(value), let request = change.request(in: value) else { return false }
    let outcome = await save(change, request: request)
    if case .saved(let receipt) = outcome { undo = change.undo(receipt, from: value) }
    return landed(outcome, change)
  }

  @discardableResult public func undoLast() async -> Bool {
    guard canChange, let undo, let request = undo.request else { return false }
    let outcome = await save(undo.before, request: request)
    if case .refused = outcome, let value, value.revision(of: undo.target) != undo.id {
      refusal = "A newer change exists; undo skipped"
    }
    return landed(outcome, undo.before)
  }

  private func save(_ change: ModelsChange, request: PreferenceRequest) async -> PreferenceSave<ModelsReceipt> {
    changes &+= 1
    let started = changes
    pending = change; undo = nil; refusal = nil; errorTarget = change.target
    defer { if changes == started { pending = nil } }
    let outcome = await readback.save {
      await request.reply(http, address: address, cookie: cookie, unreadable: "Could not read Botroom's response. Check again.", decode: ModelsReceipt.decode)
    } adopt: { _ in nil } landed: { change.matches($0) }
    if case .refused(let message) = outcome { refusal = message }
    return outcome
  }

  private func landed(_ outcome: PreferenceSave<ModelsReceipt>, _ change: ModelsChange) -> Bool {
    switch outcome {
    case .saved, .readBack:
      if readback.error == nil { errorTarget = nil }
      if case .chat = change { didChangeChat() }
      return true
    case .refused, .unconfirmed, .dropped: return false
    }
  }
}

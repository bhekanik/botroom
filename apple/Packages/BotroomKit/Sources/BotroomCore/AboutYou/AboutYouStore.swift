import BotroomContract
import Foundation
import Observation

public enum AboutYouTarget: Hashable, Sendable { case enabled, add, entry(String), export }

public enum AboutYouChange: Equatable, Sendable {
  case enabled(Bool)
  case add(text: String, category: String)
  case edit(AboutYouEntry, text: String, category: String)
  case pin(AboutYouEntry, Bool)
  case forget(AboutYouEntry)
}

extension AboutYouChange: SettingsChange {
  public var target: AboutYouTarget {
    switch self {
    case .enabled: .enabled
    case .add: .add
    case .edit(let entry, _, _), .pin(let entry, _), .forget(let entry): .entry(entry.id)
    }
  }

  func landed(in value: AboutYouSnapshot, since before: AboutYouSnapshot) -> Bool {
    func now(_ entry: AboutYouEntry) -> AboutYouEntry? { value.entries.first { $0.id == entry.id } }
    switch self {
    case .enabled(let on): return value.enabled == on
    case .add(let text, _):
      return value.entries.contains { entry in
        guard Self.oneLine(entry.text).lowercased() == Self.oneLine(text).lowercased() else { return false }
        return before.entries.first { $0.id == entry.id }.map { $0.revision < entry.revision } ?? true
      }
    case .edit(let entry, let text, let category):
      return now(entry).map { $0.text == Self.oneLine(text) && $0.category == category && $0.revision > entry.revision } ?? false
    case .pin(let entry, let pinned): return now(entry)?.pinned == pinned
    case .forget(let entry): return now(entry) == nil
    }
  }

  static func oneLine(_ text: String) -> String { text.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
}

@MainActor @Observable
public final class AboutYouStore {
  public private(set) var exporting = false
  public private(set) var notice: String?
  public var value: AboutYouSnapshot? { changes.value }
  public var pending: AboutYouChange? { changes.pending }
  public var settledLate: AboutYouChange? { changes.settledLate }
  public var busy: Bool { changes.busy }
  public var canChange: Bool { changes.canChange }
  public var error: String? { changes.problem?.message }
  public var errorTarget: AboutYouTarget? { changes.problem?.target }
  public var enabled: Bool { if case .enabled(let on) = pending { on } else { value?.enabled ?? false } }

  private let changes: SettingsChanges<AboutYouChange>
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var watchers = 0
  private var visit = 0
  private var addAttempt: (text: String, category: String, id: String)?
  private static let unreadable = "Couldn’t load About you."
  private static let unreadableSave = "Couldn’t confirm what was saved about you. Reload About you before trying again."

  init(address: BotroomAddress, cookie: String, http: any HTTPClient,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address; self.cookie = cookie; self.http = http
    self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
    changes = SettingsChanges(address: address, cookie: cookie, http: http, unconfirmed: "Couldn’t confirm your change. Check again before changing About you.",
                              isCurrent: isCurrent, onSignedOut: onSignedOut) {
      async let page = PreferenceRequest(path: "/api/v1/about-you")
        .reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: AboutYouPage.decode)
      async let names = WorkspaceNames.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable)
      return (await page).combined(with: await names) { AboutYouSnapshot($0, names: $1) }
    }
  }

  func suspend() { changes.suspend(); visit &+= 1; exporting = false; notice = nil; addAttempt = nil }
  func activate() { changes.activate() }
  func invalidate() async { if watchers > 0 { await changes.invalidate() } }

  public func watch() async {
    watchers += 1
    visit &+= 1
    let started = visit
    notice = nil
    defer { watchers -= 1; if visit == started { notice = nil } }
    Task { await changes.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func refresh() async { changes.clearProblem(); await changes.refresh() }

  public func acknowledgeSettled() {
    if case .forget = changes.settledLate { notice = Self.forgotten }
    changes.forgetUnsettled()
  }

  public func abandon(_ target: AboutYouTarget) { changes.abandon(target) }

  public func error(for target: AboutYouTarget) -> String? { errorTarget == target ? error : nil }

  public static let forgotten = "Forgotten. Your bots no longer use it."

  @discardableResult public func set(_ change: AboutYouChange) async -> Bool {
    guard canChange, let request = request(change) else { return false }
    notice = nil
    let saved: Bool
    if case .enabled = change, let names = value?.names {
      saved = await changes.save(change, request: request, unreadable: Self.unreadableSave, decode: AboutYouPage.decode) { AboutYouSnapshot($0, names: names) }
    } else {
      saved = await changes.save(change, request: request, unreadable: Self.unreadableSave, decode: Saved.decode) { _ in nil }
    }
    if saved {
      if case .add = change { addAttempt = nil }
      if case .forget = change { notice = Self.forgotten }
    }
    return saved
  }

  public func export() async -> String? {
    guard !exporting, isCurrent() else { return nil }
    let started = visit
    exporting = true
    changes.clearProblem()
    defer { if visit == started { exporting = false } }
    let result = await PreferenceRequest(path: "/api/v1/about-you/export")
      .reply(http, address: address, cookie: cookie, unreadable: "Couldn’t prepare your About you download. Try again.", decode: Export.decode)
    guard visit == started, isCurrent() else { return nil }
    switch result {
    case .value(let markdown): return markdown
    case .signedOut: onSignedOut()
    case .failed(let message): changes.report(message, on: .export)
    }
    return nil
  }

  public func exportFailed(_ message: String) { changes.report(message, on: .export) }

  private func request(_ change: AboutYouChange) -> PreferenceRequest? {
    func path(_ entry: AboutYouEntry, _ action: String) -> String { "/api/v1/about-you/entries/\(PreferenceRequest.part(entry.id))/\(action)" }
    switch change {
    case .enabled(let on): return .json("/api/v1/about-you/setting", Components.Schemas.AboutYouSetting(enabled: on))
    case .add(let text, let category):
      let id = addAttempt.flatMap { $0.text == text && $0.category == category ? $0.id : nil } ?? UUID().uuidString.lowercased()
      addAttempt = (text, category, id)
      return .json("/api/v1/about-you/entries", Components.Schemas.AboutYouAdd(actionId: id, category: category, text: text))
    case .edit(let entry, let text, let category):
      return .json(path(entry, "update"), Components.Schemas.AboutYouUpdate(category: category, expectedRevision: entry.revision, text: text))
    case .pin(let entry, let pinned):
      return .json(path(entry, "update"), Components.Schemas.AboutYouUpdate(expectedRevision: entry.revision, pinned: pinned))
    case .forget(let entry):
      return .json(path(entry, "forget"), Components.Schemas.AboutYouRevision(expectedRevision: entry.revision))
    }
  }

  private struct Saved: Decodable, Sendable {
    struct Envelope: Decodable { let data: AboutYouEntry }
    static func decode(_ body: Data) -> AboutYouEntry? { (try? JSONDecoder().decode(Envelope.self, from: body))?.data }
  }

  private struct Export {
    struct Envelope: Decodable { struct Body: Decodable { let markdown: String }; let data: Body }
    static func decode(_ body: Data) -> String? { (try? JSONDecoder().decode(Envelope.self, from: body))?.data.markdown }
  }
}

extension PreferenceReply {
  func combined<Other: Sendable, Whole: Sendable>(with other: PreferenceReply<Other>, _ join: (Value, Other) -> Whole) -> PreferenceReply<Whole> {
    switch (self, other) {
    case (.signedOut, _), (_, .signedOut): .signedOut
    case (.failed(let message), _), (_, .failed(let message)): .failed(message)
    case (.value(let first), .value(let second)): .value(join(first, second))
    }
  }
}

extension PreferenceRequest {
  static func part(_ id: String) -> String {
    id.addingPercentEncoding(withAllowedCharacters: CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")) ?? id
  }
}

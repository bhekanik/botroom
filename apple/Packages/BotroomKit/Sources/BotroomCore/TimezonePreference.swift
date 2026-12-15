import BotroomContract
import Foundation
import Observation

public struct TimezoneOption: Equatable, Identifiable, Sendable {
  public let id: String
  public let place: String

  public static func all(including chosen: String?..., device: String = TimeZone.current.identifier) -> [TimezoneOption] {
    let names = Set(TimeZone.knownTimeZoneIdentifiers.filter { $0.contains("/") } + ["UTC", device] + chosen.compactMap { $0 })
    return names.map(TimezoneOption.init(id:)).sorted {
      let order = $0.place.localizedStandardCompare($1.place)
      return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
    }
  }

  public init(id: String) {
    self.id = id
    place = (id.split(separator: "/").last.map(String.init) ?? id).replacingOccurrences(of: "_", with: " ")
  }

  public func matches(_ search: String) -> Bool {
    search.isEmpty || place.localizedStandardContains(search)
      || id.replacingOccurrences(of: "_", with: " ").localizedStandardContains(search)
  }
}

@MainActor @Observable
public final class TimezoneStore {
  private struct Saved: Sendable {
    let timezone: String?
    var owner = true
    var audit = PreferenceAudit(rows: [])
    var botId: String?
  }

  public private(set) var undoing = false
  public private(set) var undoProblem: String?
  public var lastChange: PreferenceAuditRow? { readback.value?.audit.lastChange(of: Self.setting) }
  public func lastChangeWords(_ row: PreferenceAuditRow, locale: Locale = .current) -> String {
    let zone = value.flatMap { TimeZone(identifier: $0) } ?? .current
    return readback.value?.audit.lastChangeWords(row, zone: zone, locale: locale) ?? ""
  }
  public var canUndo: Bool {
    guard let row = lastChange, let held = readback.value, held.botId != nil else { return false }
    return canChange && pending == nil && !held.audit.isSuperseded(row)
  }
  public var offersUndo: Bool {
    guard let row = lastChange, let held = readback.value else { return false }
    return !held.audit.isSuperseded(row)
  }
  public private(set) var pending: String?
  public var value: String? { readback.value.flatMap(\.timezone) }
  public var busy: Bool { readback.busy }
  public var fresh: Bool { readback.fresh }
  public var error: String? { readback.error }
  public var selected: String? { pending ?? value }
  public var canChange: Bool { readback.canChange }

  private nonisolated static let setting = "timezone"
  private static let unreadable = "Could not read your timezone. Check again."
  private let readback: PreferenceReadback<Saved>
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  var didConfirm: @MainActor () -> Void = {}
  private var changes = 0

  init(address: BotroomAddress, cookie: String, http: any HTTPClient,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address; self.cookie = cookie; self.http = http
    readback = PreferenceReadback(unconfirmed: "Could not confirm your change. Check again before changing the timezone.",
                                  isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await PreferenceRequest(path: "/api/v1/workspace?transcript=none").reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: Self.decode)
    }
  }

  func suspend() { readback.suspend(); changes &+= 1; pending = nil; undoing = false; undoProblem = nil }

  func activate() { readback.activate() }

  func invalidate() async { await readback.invalidate() }

  public func refresh() async { await readback.refresh() }

  public func set(_ timezone: String) async {
    guard canChange, timezone != value, TimeZone(identifier: timezone) != nil else { return }
    changes &+= 1
    let started = changes
    undoProblem = nil
    pending = timezone
    defer { if changes == started { pending = nil } }
    guard let body = try? JSONEncoder().encode(Components.Schemas.TimezoneSet(timezone: timezone)) else { return }
    let held = readback.value
    _ = await readback.save {
      await PreferenceRequest(path: "/api/v1/settings/timezone", body: body).reply(http, address: address, cookie: cookie, unreadable: Self.unreadable) { body in
        (try? JSONDecoder().decode(Components.Schemas.TimezoneSavedEnvelope.self, from: body)).map { Self.saved($0.data, over: held) }
      }
    } adopt: { $0 } landed: { $0.timezone == timezone } confirmed: { didConfirm() }
  }

  public func followDevice(_ device: String = TimeZone.autoupdatingCurrent.identifier, defaults: UserDefaults = .standard) async {
    let key = "BotroomDeviceTimezone.\(address.origin.absoluteString)"
    guard device.contains("/"), defaults.string(forKey: key) != device else { return }
    await refresh()
    guard canChange, let held = readback.value, held.owner else { return }
    if held.timezone != device { await set(device) }
    if value == device { defaults.set(device, forKey: key) }
  }

  public func undo() async {
    guard canUndo, !undoing, let row = lastChange, let botId = readback.value?.botId,
          let request = PreferenceRequest.json("/api/v1/preferences/undo", Components.Schemas.PreferenceUndo(botId: botId, expectedRevision: row.id, id: row.id)) else { return }
    let started = changes
    undoing = true
    undoProblem = nil
    defer { if changes == started { undoing = false } }
    let outcome = await readback.change(unconfirmed: "Could not confirm the undo. Check again before changing the timezone.", send: {
      await request.changeReply(http, address: address, cookie: cookie, unreadable: Self.unreadable) { _ in true }
    }, landed: {
      let reply = await PreferenceRequest(path: "/api/v1/workspace?transcript=none").reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: Self.decode)
      guard case .value(let now) = reply else { return nil }
      return now.audit.wasUndone(row)
    }).0
    guard changes == started else { return }
    switch outcome {
    case .done: didConfirm()
    case .refused(let words): undoProblem = words
    case .dropped: break
    }
  }

  private nonisolated static func saved(_ reply: Components.Schemas.TimezoneSaved, over held: Saved?) -> Saved {
    let rows = held?.audit.rows ?? []
    let id = reply.auditId
    guard id > 0, !rows.contains(where: { $0.id == id }) else { return Saved(timezone: reply.timezone, owner: held?.owner ?? true, audit: held?.audit ?? PreferenceAudit(rows: []), botId: held?.botId) }
    let row = PreferenceAuditRow(id: id, actor: "human", setting: setting, before: text(held?.timezone), after: text(reply.timezone), created: .now)
    return Saved(timezone: reply.timezone, owner: held?.owner ?? true, audit: PreferenceAudit(rows: [row] + rows), botId: held?.botId)
  }

  private nonisolated static func text(_ timezone: String?) -> String {
    (try? JSONEncoder().encode(timezone)).map { String(decoding: $0, as: UTF8.self) } ?? "null"
  }

  private nonisolated static func decode(_ body: Data) -> Saved? {
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any],
          let settings = data["settings"] as? [String: Any] else { return nil }
    return Saved(timezone: JSON.string(settings["timezone"]), owner: (data["viewer"] as? [String: Any])?["owner"] as? Bool != false, audit: PreferenceAudit(data), botId: JSON.objects(data["bots"]).lazy.compactMap { JSON.string($0["id"]) }.first)
  }
}

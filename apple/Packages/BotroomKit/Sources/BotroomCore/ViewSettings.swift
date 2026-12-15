import BotroomContract
import Foundation
import Observation

public enum TranscriptView: String, Codable, Sendable { case standard = "default", nerd = "all" }

enum ViewSettingsRead: Sendable { case value(Bool), signedOut, failed }

struct ViewSettingsClient: Sendable {
  let http: any HTTPClient

  func read(_ address: BotroomAddress, cookie: String) async -> ViewSettingsRead {
    await request(address, cookie: cookie, change: nil)
  }

  func save(_ value: Bool, address: BotroomAddress, cookie: String) async -> ViewSettingsRead {
    await request(address, cookie: cookie, change: value)
  }

  private func request(_ address: BotroomAddress, cookie: String, change: Bool?) async -> ViewSettingsRead {
    var request = URLRequest(url: address.url(change == nil ? "/api/v1/workspace?transcript=none" : "/api/v1/settings/view"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    if let change {
      request.httpMethod = "POST"
      request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try? JSONEncoder().encode(Components.Schemas.ViewSettingsSet(nerdView: change))
    }
    let response: HTTPResult
    do { response = try await http.send(request) } catch { return .failed }
    switch ServerReply.v1(status: response.status, body: response.body) {
    case .ok(let body):
      if change != nil {
        guard let saved = try? JSONDecoder().decode(Components.Schemas.ViewSettingsEnvelope.self, from: body) else { return .failed }
        return .value(saved.data.nerdView)
      }
      struct WorkspaceView: Decodable {
        struct Body: Decodable { let viewSettings: Components.Schemas.ViewSettings }
        let data: Body
      }
      guard (try? JSONDecoder().decode(Components.Schemas.WorkspaceEnvelope.self, from: body)) != nil,
            let saved = try? JSONDecoder().decode(WorkspaceView.self, from: body) else { return .failed }
      return .value(saved.data.viewSettings.nerdView)
    case .botroomError(let status, let code, _): return status == 401 || code == "auth_required" ? .signedOut : .failed
    case .authError, .notBotroom: return .failed
    }
  }
}

@MainActor @Observable
public final class ViewSettingsStore {
  public private(set) var hasFreshValue = false
  public private(set) var confirmed: Bool?
  public private(set) var pending: Bool?
  public private(set) var busy = false
  public private(set) var needsReadback = false
  public private(set) var error: String?
  public var selected: Bool { pending ?? confirmed ?? false }
  public var canChange: Bool { hasFreshValue && !busy && !needsReadback && active }
  public var recoveryTitle: String { needsReadback || !hasFreshValue ? "Check again" : "Try again" }

  private let client: ViewSettingsClient
  private let address: BotroomAddress
  private let cookie: String
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  var didConfirm: @MainActor (Bool) -> Void = { _ in }
  private var refreshPending = false
  private var retryValue: Bool?
  private var generation = 0
  private var active = true

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool,
       onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address; self.cookie = cookie; client = ViewSettingsClient(http: http)
    self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
  }

  func restore(_ value: Bool?) { confirmed = value; hasFreshValue = false }

  func suspend() {
    hasFreshValue = false
    active = false
    generation &+= 1
    if pending != nil { needsReadback = true }
    pending = nil
    refreshPending = false
  }

  func resume() async { active = true; await refresh() }

  public func refresh() async {
    guard active, isCurrent() else { return }
    refreshPending = true
    hasFreshValue = false
    guard !busy else { return }
    busy = true
    let started = generation
    defer { finishRequest() }
    while refreshPending, valid(started) {
      refreshPending = false
      let result = await client.read(address, cookie: cookie)
      guard valid(started) else { return }
      applyRead(result)
    }
  }

  public func set(_ value: Bool) async {
    guard canChange, value != confirmed else { return }
    let started = generation
    busy = true
    pending = value
    retryValue = nil
    defer { if generation == started { pending = nil }; finishRequest() }
    let result = await client.save(value, address: address, cookie: cookie)
    guard valid(started) else { return }
    switch result {
    case .value(let saved): confirm(saved); error = nil
    case .signedOut: onSignedOut(); return
    case .failed:
      needsReadback = true
      let readback = await client.read(address, cookie: cookie)
      guard valid(started) else { return }
      applyRead(readback)
      if needsReadback { error = "Could not confirm your change. Check again before changing Nerd view." }
      else if confirmed != value { retryValue = value; error = "Could not save Nerd view. Try again." }
    }
    pending = nil
    while refreshPending, valid(started) {
      refreshPending = false
      let result = await client.read(address, cookie: cookie)
      guard valid(started) else { return }
      applyRead(result)
    }
  }

  public func recover() async {
    if needsReadback || !hasFreshValue { await refresh() }
    else if let retryValue { await set(retryValue) }
    else { await refresh() }
  }

  private func finishRequest() {
    busy = false
    if refreshPending, active, isCurrent() { Task { await refresh() } }
  }

  private func valid(_ started: Int) -> Bool { generation == started && active && isCurrent() }

  private func confirm(_ value: Bool) {
    let changed = confirmed != value
    confirmed = value
    hasFreshValue = true
    needsReadback = false
    if changed { didConfirm(value) }
  }

  private func applyRead(_ result: ViewSettingsRead) {
    switch result {
    case .value(let value): confirm(value); error = nil
    case .signedOut: onSignedOut()
    case .failed: hasFreshValue = false; error = needsReadback ? "Could not confirm your change. Check again before changing Nerd view." : "Could not read Nerd view. Check again."
    }
  }
}

import Foundation
import Observation

enum PreferenceReply<Value: Sendable>: Sendable {
  case value(Value), signedOut, failed(String)
}

enum PreferenceSave<Receipt: Sendable>: Sendable {
  case saved(Receipt), readBack, refused(String), unconfirmed, dropped
}

struct PreferenceRequest: Sendable {
  static let unreachable = "Could not connect to Botroom. Check again."

  var path: String
  var body: Data?
  var timeout: TimeInterval?
  var contentType = "application/json"

  func serverReply(_ http: any HTTPClient, address: BotroomAddress, cookie: String) async -> ServerReply? {
    var request = URLRequest(url: address.url(path))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    if let body {
      request.httpMethod = "POST"
      request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
      request.setValue(contentType, forHTTPHeaderField: "Content-Type")
      request.httpBody = body
    }
    if let timeout { request.timeoutInterval = timeout }
    guard let result = try? await http.send(request) else { return nil }
    return ServerReply.v1(status: result.status, body: result.body)
  }

  func reply<Value: Sendable>(_ http: any HTTPClient, address: BotroomAddress, cookie: String, unreadable: String,
                              decode: @Sendable (Data) -> Value?) async -> PreferenceReply<Value> {
    switch await serverReply(http, address: address, cookie: cookie) {
    case nil: return .failed(Self.unreachable)
    case .ok(let body): return decode(body).map { .value($0) } ?? .failed(unreadable)
    case .botroomError(let status, let code, let message):
      return status == 401 || code == "auth_required" ? .signedOut : .failed(message)
    default: return .failed("Could not read Botroom's response. Check again.")
    }
  }
}

@MainActor @Observable
final class PreferenceReadback<Value: Sendable> {
  private(set) var value: Value?
  private(set) var busy = false
  private(set) var saving = false
  private(set) var fresh = false
  private(set) var error: String?
  private(set) var signedOut = false
  var canChange: Bool { active && fresh && !busy && isCurrent() }

  private let unconfirmed: String
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let read: @Sendable () async -> PreferenceReply<Value>
  private var active = true
  private var requested = false
  private var refreshPending = false
  private var generation = 0

  init(unconfirmed: String, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void,
       read: @escaping @Sendable () async -> PreferenceReply<Value>) {
    self.unconfirmed = unconfirmed
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    self.read = read
  }

  func suspend() {
    active = false; fresh = false; generation &+= 1; refreshPending = false
  }

  func activate() { active = true; signedOut = false }

  func invalidate() async {
    if requested { await refresh() }
  }

  func refresh() async {
    guard active, isCurrent() else { return }
    requested = true; fresh = false; refreshPending = true
    guard !busy else { return }
    busy = true
    defer { finish() }
    await readPending(generation)
  }

  func save<Receipt: Sendable>(send: () async -> PreferenceReply<Receipt>, adopt: (Receipt) -> Value?,
                               landed: (Value) -> Bool, confirmed: () -> Void = {}) async -> PreferenceSave<Receipt> {
    guard canChange else { return .dropped }
    let started = generation
    busy = true; saving = true; fresh = false; error = nil
    defer { saving = false; finish() }
    let result = await send()
    guard valid(started) else { return .dropped }
    var outcome: PreferenceSave<Receipt>
    switch result {
    case .value(let receipt):
      outcome = .saved(receipt)
      confirmed()
      if let next = adopt(receipt) { value = next; fresh = true } else { apply(await read(), started) }
    case .signedOut: signedOut = true; onSignedOut(); return .dropped
    case .failed(let message):
      apply(await read(), started)
      guard valid(started) else { return .dropped }
      if !fresh { outcome = .unconfirmed; error = unconfirmed }
      else if let value, landed(value) { outcome = .readBack; confirmed() }
      else { outcome = .refused(message); error = message }
    }
    await readPending(started)
    return valid(started) ? outcome : .dropped
  }

  private func readPending(_ started: Int) async {
    while refreshPending, valid(started) {
      refreshPending = false
      apply(await read(), started)
    }
  }

  private func apply(_ result: PreferenceReply<Value>, _ started: Int) {
    guard valid(started) else { return }
    switch result {
    case .value(let next): value = next; fresh = true; error = nil
    case .signedOut: signedOut = true; onSignedOut()
    case .failed(let message): fresh = false; error = message
    }
  }

  private func valid(_ started: Int) -> Bool { generation == started && active && isCurrent() }

  private func finish() {
    busy = false
    if refreshPending, active, isCurrent() { Task { await refresh() } }
  }
}

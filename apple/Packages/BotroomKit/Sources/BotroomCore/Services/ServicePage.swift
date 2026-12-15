import Foundation
import Observation

@MainActor @Observable
public final class ServicePage<Value: Sendable> {
  public struct Problem: Equatable, Sendable {
    public let key: String?
    public let message: String
  }

  public private(set) var pending: String?
  public private(set) var landedLate: String?
  public var value: Value? { readback.value }
  public var busy: Bool { readback.busy }
  public var fresh: Bool { readback.fresh }
  public var canChange: Bool { readback.canChange }
  public var isSignedOut: Bool { readback.signedOut }
  public var problem: Problem? { refusal ?? readback.error.map { Problem(key: nil, message: $0) } }

  let readback: PreferenceReadback<Value>
  var didChange: @MainActor () -> Void = {}
  private var refusal: Problem?
  private var unsettled: Unsettled?
  private var attempts = 0
  private var watchers = 0
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let decode: @Sendable (Data) -> Value?

  public static var unconfirmed: String { "Couldn’t confirm your change. Check again before you send it again." }
  private static var unreadable: String { "Could not read Botroom's response. Check again." }

  private struct Unsettled {
    let key: String
    let before: Value
    let landed: (Value, Value) -> Bool
  }

  init(account: ServiceAccount, read: @escaping @Sendable (ServiceAccount) async -> PreferenceReply<Value>, decode: @escaping @Sendable (Data) -> Value?) {
    address = account.address; cookie = account.cookie; http = account.http
    self.decode = decode
    readback = PreferenceReadback(unconfirmed: Self.unconfirmed, isCurrent: account.isCurrent, onSignedOut: account.onSignedOut) { await read(account) }
  }

  convenience init(account: ServiceAccount, path: String, unreadable: String, decode: @escaping @Sendable (Data) -> Value?) {
    self.init(account: account, read: { account in
      await PreferenceRequest(path: path).reply(account.http, address: account.address, cookie: account.cookie, unreadable: unreadable, decode: decode)
    }, decode: decode)
  }

  public func error(for key: String) -> String? { problem.flatMap { $0.key == key ? $0.message : nil } }
  public var pageError: String? { problem.flatMap { $0.key == nil ? $0.message : nil } }

  func report(_ message: String, on key: String) { refusal = Problem(key: key, message: message) }

  func suspend() {
    if let pending { refusal = Problem(key: pending, message: Self.unconfirmed) }
    attempts &+= 1
    pending = nil
    readback.suspend()
  }

  func activate() { readback.activate() }

  func invalidate(unwatched: Bool = false) async {
    guard unwatched || watchers > 0 else { return }
    await readback.invalidate()
    settle()
  }

  public func refresh() async {
    if unsettled == nil { refusal = nil }
    await readback.refresh()
    settle()
  }

  public func watch() async {
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh(); settle() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func forget(_ key: String) {
    if refusal?.key == key { refusal = nil }
    if pending == nil, unsettled?.key == key { unsettled = nil }
    if landedLate == key { landedLate = nil }
  }

  @discardableResult
  func change(_ key: String, _ request: PreferenceRequest?, landed: @escaping (_ before: Value, _ now: Value) -> Bool) async -> Bool {
    await change(key, request, decode: decode, adopt: { $0 }, landed: landed) != nil
  }

  func change<Receipt: Sendable>(_ key: String, _ request: PreferenceRequest?, decode: @escaping @Sendable (Data) -> Receipt?, adopt: (Receipt) -> Value?,
                                 landed: @escaping (_ before: Value, _ now: Value) -> Bool) async -> ServiceReceipt<Receipt>? {
    guard canChange, let before = value, let request else { return nil }
    attempts &+= 1
    let started = attempts
    pending = key; refusal = nil; landedLate = nil
    unsettled = Unsettled(key: key, before: before, landed: landed)
    defer { if attempts == started { pending = nil } }
    var lost = false
    let outcome = await readback.save {
      switch await request.changeReply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: decode) {
      case .value(let receipt): return .value(receipt)
      case .signedOut: return .signedOut
      case .refused(let message): return .failed(message)
      case .lost(let message):
        lost = true
        return .failed([PreferenceRequest.unreachable, Self.unreadable].contains(message) ? Self.unconfirmed : message)
      }
    } adopt: { adopt($0) } landed: { lost && landed(before, $0) }
    guard attempts == started else { return nil }
    switch outcome {
    case .saved(let receipt):
      unsettled = nil
      didChange()
      return .reply(receipt)
    case .readBack:
      unsettled = nil
      didChange()
      return .readBack
    case .refused(let message):
      refusal = Problem(key: key, message: message)
      if !lost { unsettled = nil }
      return nil
    case .unconfirmed:
      refusal = Problem(key: key, message: Self.unconfirmed)
      return nil
    case .dropped: return nil
    }
  }

  private func settle() {
    guard let unsettled, pending == nil, fresh, let value else { return }
    if unsettled.landed(unsettled.before, value) {
      self.unsettled = nil
      refusal = nil
      landedLate = unsettled.key
      didChange()
    }
  }
}

enum ServiceReceipt<Receipt: Sendable>: Sendable {
  case reply(Receipt), readBack
  var receipt: Receipt? { if case .reply(let receipt) = self { receipt } else { nil } }
}

public enum ServiceRead<Value: Sendable>: Sendable {
  case value(Value), failed(String), dropped
}

struct ServiceAccount: Sendable {
  let address: BotroomAddress
  let cookie: String
  let http: any HTTPClient
  let isCurrent: @MainActor () -> Bool
  let onSignedOut: @MainActor () -> Void

  func reply<Value: Sendable>(_ path: String, unreadable: String, decode: @escaping @Sendable (Data) -> Value?) async -> PreferenceReply<Value> {
    await PreferenceRequest(path: path).reply(http, address: address, cookie: cookie, unreadable: unreadable, decode: decode)
  }
}

struct ServiceEnvelope<Value: Decodable>: Decodable {
  let data: Value

  static func decode(_ body: Data) -> Value? { (try? JSONDecoder().decode(Self.self, from: body))?.data }
}

struct WireFlag: Decodable {
  let on: Bool

  init(from decoder: Decoder) throws {
    let value = try decoder.singleValueContainer()
    if let flag = try? value.decode(Bool.self) { on = flag } else { on = try value.decode(Double.self) != 0 }
  }
}

struct Lenient<Row: Decodable>: Decodable {
  let rows: [Row]
  private struct Attempt: Decodable {
    let row: Row?
    init(from decoder: Decoder) throws { row = try? Row(from: decoder) }
  }
  init(from decoder: Decoder) throws { rows = try [Attempt](from: decoder).compactMap(\.row) }
}

extension PreferenceRequest {
  static func service(_ path: String, _ body: some Encodable, timeout: TimeInterval = 60) -> PreferenceRequest? {
    guard var request = PreferenceRequest.json(path, body) else { return nil }
    request.timeout = timeout
    return request
  }

  static func service(_ path: String, timeout: TimeInterval = 60) -> PreferenceRequest {
    PreferenceRequest(path: path, body: Data("{}".utf8), timeout: timeout)
  }
}

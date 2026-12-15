import Foundation
import Observation
import Synchronization

protocol SettingsChange: Equatable, Sendable {
  associatedtype Value: Sendable
  associatedtype Target: Hashable & Sendable
  var target: Target { get }
  func landed(in value: Value, since before: Value) -> Bool
}

final class RefusalWatch: HTTPClient {
  private let http: any HTTPClient
  private let status = Mutex<Int?>(nil)
  var refused: Bool { status.withLock { $0.map { (400..<500).contains($0) } ?? false } }

  init(_ http: any HTTPClient) { self.http = http }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let result = try await http.send(request)
    status.withLock { $0 = result.status }
    return result
  }
}

@MainActor @Observable
final class SettingsChanges<Change: SettingsChange> {
  struct Problem { let target: Change.Target?; let message: String }

  private(set) var pending: Change?
  private var unsettled: (change: Change, before: Change.Value)?
  private var refusal: Problem?
  private var changes = 0
  private let readback: PreferenceReadback<Change.Value>
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient

  var value: Change.Value? { readback.value }
  var busy: Bool { readback.busy }
  var fresh: Bool { readback.fresh }
  var canChange: Bool { readback.canChange }
  var problem: Problem? {
    if let refusal { return refusal }
    return readback.error.map { Problem(target: unsettled?.change.target, message: $0) }
  }
  var unsettledBefore: Change.Value? { unsettled?.before }
  var settledLate: Change? {
    guard let unsettled, fresh, pending == nil, let value, unsettled.change.landed(in: value, since: unsettled.before) else { return nil }
    return unsettled.change
  }

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, unconfirmed: String,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void,
       read: @escaping @Sendable () async -> PreferenceReply<Change.Value>) {
    self.address = address; self.cookie = cookie; self.http = http
    readback = PreferenceReadback(unconfirmed: unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut, read: read)
  }

  func suspend() { readback.suspend(); changes &+= 1; pending = nil; refusal = nil }
  func activate() { readback.activate() }
  func invalidate() async { await readback.invalidate() }
  func refresh() async { await readback.refresh() }
  func settle() async {
    let deadline = ContinuousClock.now + .seconds(3)
    while busy, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(20)) }
  }
  func clearProblem() { refusal = nil }
  func forgetUnsettled() { unsettled = nil }
  func abandon(_ target: Change.Target) {
    if refusal?.target == target { refusal = nil }
    if pending == nil, unsettled?.change.target == target { unsettled = nil }
  }
  func report(_ message: String, on target: Change.Target) { refusal = Problem(target: target, message: message) }

  func save<Receipt: Sendable>(_ change: Change, request: PreferenceRequest, unreadable: String,
                               decode: @escaping @Sendable (Data) -> Receipt?,
                               adopt: (Receipt) -> Change.Value?) async -> Bool {
    guard canChange, let before = value else { return false }
    changes &+= 1
    let started = changes
    pending = change; unsettled = (change, before); refusal = nil
    defer { if changes == started { pending = nil } }
    let watch = RefusalWatch(http)
    let outcome = await readback.save {
      await request.reply(watch, address: address, cookie: cookie, unreadable: unreadable, decode: decode)
    } adopt: { adopt($0) } landed: { !watch.refused && change.landed(in: $0, since: before) }
    switch outcome {
    case .saved, .readBack:
      unsettled = nil
      return true
    case .refused(let message):
      unsettled = nil
      refusal = Problem(target: change.target, message: message)
      return false
    case .unconfirmed, .dropped: return false
    }
  }
}

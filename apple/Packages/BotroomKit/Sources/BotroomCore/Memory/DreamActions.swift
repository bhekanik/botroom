import Foundation
import Observation

public struct DreamAllRunGlance: Equatable, Sendable, Decodable {
  public let id: String
  let status: String
  public var active: Bool { status == "running" }
}

@MainActor @Observable
public final class DreamActions {
  public private(set) var busy = false
  private let account: ServiceAccount
  @ObservationIgnored private var heldRequests: [String: String] = [:]
  @ObservationIgnored private var generation = 0
  static let runUnconfirmed = "Couldn’t confirm the dream run. Reload before starting another run."
  static let busyNow = "Dreaming is still starting. Try again in a moment."

  init(_ account: ServiceAccount) { self.account = account }

  func suspend() { generation &+= 1; busy = false }

  func confirmAllStarted() { heldRequests["dream-all"] = nil }

  struct Outcome: Sendable { let problem: String?; var lost = false }

  func startAll() async -> Outcome {
    await send(key: "dream-all", path: "/api/v1/dream-all", request: true, unreadable: Self.runUnconfirmed) { DreamAllRunReply.decode($0)?.running }
  }

  func stopAll(runId: String) async -> Outcome {
    await send(key: "stop:\(runId)", path: "/api/v1/dream-all/runs/\(CommandClient.part(runId))/stop", request: false, unreadable: Self.runUnconfirmed) { DreamAllRunReply.decode($0).map { _ in true } }
  }

  private func send(key: String, path: String, request withId: Bool, unreadable: String, running: @escaping @Sendable (Data) -> Bool?) async -> Outcome {
    struct Body: Encodable { let requestId: String }
    guard account.isCurrent() else { return Outcome(problem: nil) }
    guard !busy else { return Outcome(problem: Self.busyNow) }
    let started = generation
    busy = true
    defer { if generation == started { busy = false } }
    var replayed = false
    while true {
      let held = withId ? heldRequests[key] : nil
      let requestId = held ?? UUID().uuidString.lowercased()
      let request = withId ? PreferenceRequest.service(path, Body(requestId: requestId)) : PreferenceRequest.service(path)
      guard let request else { return Outcome(problem: unreadable) }
      if withId { heldRequests[key] = requestId }
      let reply: ChangeReply<Bool> = await request.changeReply(account.http, address: account.address, cookie: account.cookie, unreadable: unreadable, decode: running)
      guard generation == started, account.isCurrent() else { return Outcome(problem: nil) }
      switch reply {
      case .value(let active):
        heldRequests[key] = nil
        if held != nil, !active, !replayed { replayed = true; continue }
        return Outcome(problem: nil)
      case .refused(let message): heldRequests[key] = nil; return Outcome(problem: message)
      case .lost(let message): return Outcome(problem: message, lost: true)
      case .signedOut: heldRequests[key] = nil; account.onSignedOut(); return Outcome(problem: nil)
      }
    }
  }

  private struct DreamAllRunReply: Decodable {
    let id: String
    let status: String
    var running: Bool { status == "running" }
    static func decode(_ body: Data) -> DreamAllRunReply? { ServiceEnvelope<DreamAllRunReply>.decode(body) }
  }
}

extension RoomStore {
  public var dreamAllRun: DreamAllRunGlance? { services.workspace?.dreamAllRun }

  public func startDream(botId: String) async -> String? {
    let dream = botProfiles.dream(forBot: botId)
    if dream.value == nil { await dream.refresh() }
    switch await dream.start() {
    case .done: return nil
    case .refused(let message): return message
    case .dropped: return dream.readError ?? DreamActions.busyNow
    }
  }

  public func startDreamAll() async -> String? {
    let outcome = await services.dreams.startAll()
    await services.tools.workspace.refresh()
    guard outcome.lost, dreamAllRun?.active == true else { return outcome.problem }
    services.dreams.confirmAllStarted()
    return nil
  }

  public func stopDreamAll(runId: String) async -> String? {
    let outcome = await services.dreams.stopAll(runId: runId)
    await services.tools.workspace.refresh()
    return outcome.lost && dreamAllRun.map({ $0.id != runId || !$0.active }) == true ? nil : outcome.problem
  }
}

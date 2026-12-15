import Foundation
import Observation

public struct BoundaryProof: Equatable, Sendable {
  public let verified: String
  public let lines: [String]
}

@MainActor @Observable
public final class ComputersStore {
  public struct ToolNotice: Equatable, Sendable {
    public let words: String
    let workerId: String
    let change: Int
    let before: Set<String>
  }

  public enum Key {
    public static func access(_ id: String) -> String { "access:\(id)" }
    public static func tools(_ id: String) -> String { "tools:\(id)" }
    public static func revoke(_ id: String) -> String { "revoke:\(id)" }
  }

  public static let onlyYours = "Only computers you add appear here, and only your own requests use them. Each account adds and manages its own."
  public static let toolsHelp = "Bots can use the ones you switch on here, whatever Access is set to. Settings → Tools lists every tool."
  public static let revokeMessage = "Its bots lose access immediately and its running tasks are cancelled. Anything those tasks already started outside Botroom may still need a look. To use it again, add it with a new code."
  static let unconfirmedCheck = "Couldn’t confirm the check. Look at the computer, then try again."

  public let page: ServicePage<PairedComputers>
  public private(set) var toolNotice: ToolNotice?
  public var value: PairedComputers? { page.value }

  private let account: ServiceAccount

  init(_ account: ServiceAccount) {
    self.account = account
    page = ServicePage(account: account, path: "/api/v1/workspace?transcript=none", unreadable: "Couldn’t load your computers", decode: PairedComputers.decode)
  }

  func suspend() { page.suspend(); toolNotice = nil }

  public func dismiss(_ notice: ToolNotice?) { if toolNotice == notice { toolNotice = nil } }

  @discardableResult public func setAccess(_ machine: PairedMachine, _ level: ComputerAccessLevel) async -> Bool {
    guard !machine.revoked, let now = value?.machine(machine.id), now.access == machine.access, level != now.access else { return false }
    return await change(Key.access(machine.id), "\(Self.path(machine.id))/access", ["access": level.rawValue]) { _, now in now.machine(machine.id)?.access == level }
  }

  @discardableResult public func setTool(_ machine: PairedMachine, _ tool: String, _ on: Bool) async -> Bool {
    struct Body: Encodable { let tools: [String]; let expectedRevision: Int }
    struct Receipt: Decodable, Sendable { let changed: Bool; let id: Int? }
    guard !machine.revoked, let now = value?.machine(machine.id), now.toolsRevision == machine.toolsRevision, now.toolsOffered.contains(tool) else { return false }
    let before = Set(now.toolsOn)
    let next = on ? now.toolsOn.filter { $0 != tool } + [tool] : now.toolsOn.filter { $0 != tool }
    toolNotice = nil
    let request = PreferenceRequest.service("\(Self.path(machine.id))/tools", Body(tools: next, expectedRevision: now.toolsRevision))
    let result = await page.change(Key.tools(machine.id), request, decode: ServiceEnvelope<Receipt>.decode, adopt: { _ in nil }) { _, now in
      now.machine(machine.id).map { Set($0.toolsOn) == Set(next) } ?? false
    }
    guard let result else { return false }
    let id = result.receipt.map { $0.changed ? $0.id : nil } ?? value?.machine(machine.id)?.toolsRevision
    if let id { toolNotice = ToolNotice(words: "\(tool) \(on ? "on" : "off") for bots on \(machine.title)", workerId: machine.id, change: id, before: before) }
    return true
  }

  @discardableResult public func undoTool() async -> Bool {
    guard let notice = toolNotice else { return false }
    let done = await change(Key.tools(notice.workerId), "\(Self.path(notice.workerId))/tools/undo", ["id": notice.change]) { _, now in
      now.machine(notice.workerId).map { Set($0.toolsOn) == notice.before } ?? false
    }
    if done || page.error(for: Key.tools(notice.workerId)) != ServicePage<PairedComputers>.unconfirmed { toolNotice = nil }
    return done
  }

  @discardableResult public func revoke(_ machine: PairedMachine) async -> Bool {
    guard !machine.revoked else { return false }
    return await change(Key.revoke(machine.id), "\(Self.path(machine.id))/revoke", [String: String]()) { _, now in now.machine(machine.id)?.revoked ?? true }
  }

  public func checkBoundary(_ machine: PairedMachine, now: Date = .now) async -> ServiceRead<BoundaryProof> {
    struct Checked: Decodable { let directSocket: String; let checkedAt: Double }
    struct Trust: Decodable {
      struct Computer: Decodable { let id: String; let boundaries: [String] }
      let computers: [Computer]
    }
    guard account.isCurrent() else { return .dropped }
    let request = PreferenceRequest.service("\(Self.path(machine.id))/boundary-check")
    let reply: ChangeReply<Checked> = await request.changeReply(account.http, address: account.address, cookie: account.cookie, unreadable: Self.unconfirmedCheck, decode: ServiceEnvelope<Checked>.decode)
    guard account.isCurrent() else { return .dropped }
    switch reply {
    case .signedOut: account.onSignedOut(); return .dropped
    case .refused(let message): return .failed(message)
    case .lost: return .failed(Self.unconfirmedCheck)
    case .value(let checked):
      let trust: PreferenceReply<Trust> = await account.reply("/api/v1/trust/computers", unreadable: "Couldn’t load this computer’s boundaries.", decode: ServiceEnvelope<Trust>.decode)
      guard account.isCurrent() else { return .dropped }
      switch trust {
      case .signedOut: account.onSignedOut(); return .dropped
      case .failed(let message): return .failed(message)
      case .value(let trust):
        let boundaries = trust.computers.first { $0.id == machine.id }?.boundaries ?? []
        let lines = boundaries.map { Self.boundaries[$0] ?? $0 } + [Self.direct[checked.directSocket] ?? Self.direct["unknown"]!]
        return .value(BoundaryProof(verified: Self.verified(checked.checkedAt, now: now), lines: lines))
      }
    }
  }

  public func enrollment(_ plan: ComputerPlan, bots: [String]) -> ComputerEnrollment { ComputerEnrollment(account: account, plan: plan, botIds: plan.botIds(bots)) }

  static func verified(_ at: Double, now: Date) -> String {
    let minutes = max(0, Int(((now.timeIntervalSince1970 - at / 1000) / 60).rounded()))
    if minutes < 1 { return "Verified just now." }
    if minutes < 60 { return "Verified \(minutes) min ago." }
    let hours = Int((Double(minutes) / 60).rounded())
    return hours < 24 ? "Verified \(hours) h ago." : "Verified \(Int((Double(hours) / 24).rounded())) d ago."
  }

  private static let boundaries = [
    "hard": "Bot computers here can open any public website over HTTPS without asking. Your network and this computer stay blocked.",
    "open": "Bot computers here reach the internet directly, and your network and this computer stay blocked. Its owner can turn on the egress proxy to list each connection in Safety.",
    "approval-only": ComputerAccessLevel.boundary,
  ]
  private static let direct = [
    "open": "A command here opened a direct connection, so nothing but your approval stands in the way.",
    "blocked": "A command here could not open a direct connection.",
    "unknown": "The check could not tell whether a command here can open a direct connection.",
  ]

  private static func path(_ id: String) -> String { "/api/v1/computers/\(PreferenceRequest.part(id))" }

  private func change(_ key: String, _ path: String, _ body: some Encodable, landed: @escaping (PairedComputers, PairedComputers) -> Bool) async -> Bool {
    await page.change(key, .service(path, body), decode: { _ in true }, adopt: { _ in nil }, landed: landed) != nil
  }
}

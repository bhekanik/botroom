import Foundation
import Observation

public struct OutsideService: Equatable, Identifiable, Sendable, Decodable {
  public struct Reference: Equatable, Sendable, Decodable {
    public let note: String?
    private let url: String?
    private let infoUrl: String?
    public var link: URL? { url.flatMap(ServiceLink.https) }
    public var infoLink: URL? { infoUrl.flatMap(ServiceLink.https) }
  }

  public let id: String
  public let name: String
  public let purpose: String
  public let receives: String
  public let dpa: Reference
  public let privacy: Reference
  let group: String
  private let accounts: String
  private let allowed: Bool
  private let state: String

  var canReceiveData: Bool { allowed && state != "off" && state != "computer" }

  public var isReplyProvider: Bool { group == "models" && allowed && (state == "on" || state == "ready") }

  public var status: (label: String, tone: ServiceTone) {
    switch state {
    case "on": ("On for you", .online)
    case "off": ("Off", .off)
    case "ready": ("Ready, no setup", .online)
    case "host": ("Part of hosting", .off)
    case "computer": ("Runs on your computer", .off)
    default: ("Can’t tell right now", .attention)
    }
  }

  public var usedBy: String? { accounts == "owner" ? (allowed ? "Only you, as workspace owner" : "Only the workspace owner") : nil }
}

public struct OutsideTechnology: Equatable, Identifiable, Sendable, Decodable {
  public let name: String
  public let what: String
  let runsOn: String
  private let license: String
  private let version: String?
  private let kind: String
  private let url: String
  public var id: String { "\(runsOn):\(name)" }
  public var link: URL? { ServiceLink.https(url) }
  public var details: String { [license, version.map { "v\($0)" }, kindLabel].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ") }

  var kindLabel: String { kind == "self-hosted" ? "Self-hosted" : "Open source" }
  func matches(_ query: String, place: String) -> Bool { OutsideServices.matches(query, [name, what, license, kindLabel, place]) }
}

public struct OutsideServices: Equatable, Sendable, Decodable {
  public struct Group<Row: Sendable>: Identifiable, Sendable {
    public let id: String
    public let label: String
    public let rows: [Row]
  }
  struct Place: Equatable, Sendable, Decodable { let id: String; let label: String }

  public let checked: String
  private let groups: [Place]
  private let runsOn: [Place]
  private let services: [OutsideService]
  private let technologies: [OutsideTechnology]

  var recipients: [OutsideService] { services.filter(\.canReceiveData) }

  public func services(matching query: String) -> [Group<OutsideService>] {
    groups.map { group in
      Group(id: group.id, label: group.label, rows: services.filter { $0.group == group.id && Self.matches(query, [$0.name, $0.purpose, $0.receives, group.label]) })
    }.filter { !$0.rows.isEmpty }
  }

  public func technologies(matching query: String) -> [Group<OutsideTechnology>] {
    runsOn.map { place in Group(id: place.id, label: place.label, rows: technologies.filter { $0.runsOn == place.id && $0.matches(query, place: place.label) }) }.filter { !$0.rows.isEmpty }
  }

  static func matches(_ query: String, _ fields: [String]) -> Bool {
    let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return wanted.isEmpty || fields.contains { $0.lowercased().contains(wanted) }
  }
}

public struct ServerConnection: Equatable, Sendable {
  public let isHidden: Bool
  public let mode: String
  public let origin: String
  public let others: [String]
  public let worker: String?

  static let hidden = ServerConnection(isHidden: true, mode: "", origin: "", others: [], worker: nil)

  static func decode(_ body: Data) -> ServerConnection? {
    struct Wire: Decodable { let effectiveMode: String; let origin: String; let origins: [String]; let workerOrigin: String }
    guard let wire = ServiceEnvelope<Wire>.decode(body) else { return nil }
    let modes = ["local": "Local", "https": "HTTPS / reverse proxy", "tailscale": "Tailscale"]
    return ServerConnection(isHidden: false, mode: modes[wire.effectiveMode] ?? wire.effectiveMode, origin: wire.origin, others: wire.origins.filter { $0 != wire.origin },
                            worker: wire.workerOrigin.isEmpty || wire.workerOrigin == wire.origin ? nil : wire.workerOrigin)
  }

  static func read(_ account: ServiceAccount) async -> PreferenceReply<ServerConnection> {
    switch await PreferenceRequest(path: "/api/v1/settings/connection").serverReply(account.http, address: account.address, cookie: account.cookie) {
    case nil: return .failed(PreferenceRequest.unreachable)
    case .ok(let body): return decode(body).map { .value($0) } ?? .failed("Couldn’t load them.")
    case .botroomError(404, _, _): return .value(hidden)
    case .botroomError(let status, let code, let message): return status == 401 || code == "auth_required" ? .signedOut : .failed(message)
    default: return .failed("Couldn’t load them.")
    }
  }
}

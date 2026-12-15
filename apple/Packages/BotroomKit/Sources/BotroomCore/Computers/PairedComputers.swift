import Foundation

public struct PairedMachine: Equatable, Identifiable, Sendable {
  public struct Tool: Equatable, Identifiable, Sendable {
    public let id: String
    public let on: Bool
    let found: Bool

    private static let descriptions = [
      "gog": "Reads your Google Drive, Calendar and Sheets; changes a Sheet only when you approve",
      "gws": "Reads your Google Drive and Calendar, read-only",
      "ms-todo": "Reads your Microsoft To Do",
      "browser_tabs": "Reads the addresses and titles of your open browser tabs, only for sites you name",
    ]
    public var help: String? { found ? Self.descriptions[id] : "Not found on this computer right now" }
  }

  public let id: String
  public let name: String
  public let online: Bool
  public let revoked: Bool
  public let access: ComputerAccessLevel?
  let capabilities: [String]
  let botIds: [String]
  let activeJobs: Int
  let platform: String?
  let offered: [String]
  let toolsOffered: [String]
  let toolsOn: [String]
  let toolsRevision: Int
  private let containment: [String: WireValue]?

  init(_ wire: Wire) {
    id = wire.id
    name = wire.name ?? ""
    online = wire.online?.on ?? false
    revoked = wire.revoked?.on ?? false
    access = wire.access.map { ComputerAccessLevel(rawValue: $0) } ?? .off
    capabilities = wire.capabilities ?? []
    botIds = wire.botIds ?? []
    activeJobs = wire.activeJobs ?? 0
    platform = wire.inventory?.platform
    offered = wire.inventory?.capabilities ?? []
    toolsOffered = wire.tools?.offered ?? []
    toolsOn = wire.tools?.on ?? []
    toolsRevision = wire.tools?.revision ?? 0
    if case .object(let fields)? = wire.inventory?.containment { containment = fields } else { containment = nil }
  }

  public var title: String { name.isEmpty ? "Unnamed computer" : name }
  public var status: String { revoked ? "Revoked" : online ? "Online" : "Offline" }
  public var tone: ServiceTone { !revoked && online ? .online : .off }

  public var platformLine: String {
    let words = platform.flatMap { $0.isEmpty ? nil : ["darwin": "macOS", "linux": "Linux", "win32": "Windows"][$0] ?? $0 } ?? "Waiting for details"
    return activeJobs > 0 ? "\(words) · \(activeJobs) running \(activeJobs == 1 ? "task" : "tasks")" : words
  }

  var ready: [String] { offered.filter(capabilities.contains) }
  public var enabledLocally: Bool { offered.contains("exec:general") }

  public var readyLine: String {
    if revoked { return "No access" }
    let all = ready + (access != .off && enabledLocally ? ["exec:general"] : [])
    return all.isEmpty ? "Nothing ready yet" : Self.summary(all).joined(separator: " · ")
  }

  public var connectedLine: String { ready.isEmpty ? "Checking what it can do…" : Self.summary(ready).joined(separator: " · ") }

  public func botsLine(_ names: [String: String]) -> String? {
    if botIds.contains("*") { return "All bots" }
    let known = botIds.compactMap { names[$0] }
    return known.isEmpty ? nil : known.joined(separator: ", ")
  }

  public var accessHelp: String {
    guard let access else { return "" }
    return access != .off && !enabledLocally ? "\(access.help) \(ComputerAccessLevel.notEnabledLocally)" : access.help
  }

  public var tools: [Tool] { toolsOffered.map { Tool(id: $0, on: toolsOn.contains($0), found: offered.contains("tool:\($0)")) } }

  public var boundaryLine: String? {
    guard !revoked, capabilities.contains("computer:host") else { return nil }
    let hosting = offered.contains("computer:host")
    let proxy = offered.contains("egress:proxy") ? Self.proxyOn : Self.proxyOff
    guard let containment else { return hosting ? "\(Self.oldHost) \(proxy)" : nil }
    guard containment["contained"]?.flag == true else {
      return "Not contained. \(containment["reason"]?.text.flatMap { Self.notContained[$0] } ?? Self.notContained["guard_probe_failed"]!)"
    }
    if containment["form"]?.text == "no_network" { return "No network at all." }
    return hosting ? "Internet only. Nothing on your network. \(proxy)" : "Internet only. Nothing on your network."
  }

  public struct Agent: Equatable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let status: String
    public var tone: ServiceTone { status == "Signed in" ? .online : status == "Offline" ? .off : .attention }
  }

  var agents: [Agent] {
    guard !revoked else { return [] }
    return [("codex", "Codex"), ("claude", "Claude Code")].filter { ready.contains("engine:\($0.0)") }.map { engine, label in
      Agent(id: "\(id):\(engine)", title: "\(label) on \(name)", status: !online ? "Offline" : ready.contains("auth:\(engine)") ? "Signed in" : "Needs sign-in")
    }
  }

  var details: String {
    "\(name) (\(id))\n  granted: \(Self.list(capabilities))\n  offered: \(Self.list(offered))\n  bots: \(Self.list(botIds))"
  }

  private static func list(_ items: [String]) -> String { items.isEmpty ? "none" : items.joined(separator: ", ") }

  static func summary(_ capabilities: [String]) -> [String] {
    var out: [String] = []
    let folders = capabilities.filter { $0.hasPrefix("workspace:") }.map { "“\($0.dropFirst("workspace:".count))”" }
    if !folders.isEmpty { out.append("\(folders.count == 1 ? "Folder" : "Folders") \(folders.joined(separator: ", "))") }
    for capability in capabilities {
      let kind = capability.prefix { $0 != ":" }
      let name = String(capability.dropFirst(kind.count + 1))
      let signedIn = capabilities.contains("auth:\(name)") ? ", signed in" : ""
      switch kind {
      case "engine": out.append((name == "claude" ? "Claude Code" : name == "codex" ? "Codex" : name) + signedIn)
      case "tool": out.append(name + signedIn)
      case "approval": out.append(name == "native" ? "Asks you before agent actions" : "Approvals: \(name)")
      default:
        if capability == "computer:host" { out.append("Hosts bot computers") }
        if capability == "exec:general" { out.append("Can run any command") }
      }
    }
    return out
  }

  private static let notContained = [
    "guard_open": "A test container reached your network when this computer started, so bot computers do not start here.",
    "guard_unprovable": "This computer could not test its network guard, so bot computers do not start here.",
    "guard_probe_failed": "The network guard test did not run, so bot computers do not start here.",
    "guard_stale": "This computer’s network guard has not reloaded since its bot account restarted, so bot computers do not start here.",
  ]
  private static let oldHost = "Not contained. This computer’s worker is too old to test its network guard."
  private static let proxyOn = "Bot computers here can open any public website over HTTPS without asking."
  private static let proxyOff = "Bot computers here reach the internet directly. Turn on computerHost.egress in this computer’s config to list each connection in Safety."

  struct Wire: Decodable {
    struct Inventory: Decodable { let platform: String?; let capabilities: [String]?; let containment: WireValue? }
    struct Tools: Decodable { let offered: [String]?; let on: [String]?; let revision: Int? }
    let id: String
    let name: String?
    let online: WireFlag?
    let revoked: WireFlag?
    let access: String?
    let capabilities: [String]?
    let botIds: [String]?
    let activeJobs: Int?
    let inventory: Inventory?
    let tools: Tools?
  }
}

public struct BotComputersBudget: Equatable, Sendable {
  public let usage: String
  public let notice: String
}

public struct PairedComputers: Equatable, Sendable {
  public let machines: [PairedMachine]
  public let budget: BotComputersBudget?
  public let botNames: [String: String]

  public var agents: [PairedMachine.Agent] { machines.flatMap(\.agents) }
  public var details: String { machines.map(\.details).joined(separator: "\n\n") }
  public func machine(_ id: String) -> PairedMachine? { machines.first { $0.id == id } }

  static func decode(_ body: Data) -> PairedComputers? {
    struct Bot: Decodable { let id: String; let name: String }
    struct Budget: Decodable { let usedMs: Double?; let limitMs: Double? }
    struct Cloud: Decodable { let enabled: Bool?; let persistent: Bool?; let budget: Budget?; let notice: String? }
    struct Wire: Decodable { let bots: Lenient<Bot>; let workers: Lenient<PairedMachine.Wire>?; let cloud: Cloud? }
    guard let wire = ServiceEnvelope<Wire>.decode(body) else { return nil }
    let machines = (wire.workers?.rows ?? []).map(PairedMachine.init)
    var budget: BotComputersBudget?
    if let cloud = wire.cloud, cloud.enabled == true {
      let used = minutes(cloud.budget?.usedMs)
      budget = BotComputersBudget(usage: cloud.persistent == true ? "\(used) minutes used" : "\(used) of \(minutes(cloud.budget?.limitMs)) minutes used", notice: cloud.notice ?? "")
    }
    return PairedComputers(machines: machines.filter { !$0.revoked } + machines.filter(\.revoked), budget: budget,
                           botNames: Dictionary(wire.bots.rows.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first }))
  }

  private static func minutes(_ ms: Double?) -> String {
    ms.map { String(format: $0 < 600_000 ? "%.1f" : "%.0f", locale: Locale(identifier: "en"), $0 / 60_000) } ?? "—"
  }
}

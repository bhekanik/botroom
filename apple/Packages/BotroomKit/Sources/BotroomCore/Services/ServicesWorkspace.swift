import Foundation

public struct ServicesWorkspace: Equatable, Sendable {
  public struct Computer: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let online: Bool
    let offered: [String]
    let on: [String]
    let capabilities: [String]
  }
  public struct LocalTool: Equatable, Identifiable, Sendable, Decodable {
    public let id: String
    public let name: String
    public let available: Bool
    public let permissions: String
    public let description: String
  }
  public struct ConnectorCheck: Equatable, Identifiable, Sendable, Decodable {
    public let workerId: String
    public let computer: String
    public let email: String
    public let service: String
    public let label: String
    public let code: String
    public let message: String
    public let fix: String
    public let link: String?
    let checked: Double?
    public var id: String { "\(workerId):\(email):\(service)" }
  }

  public let owner: Bool
  public let ownerName: String
  public let computers: [Computer]
  public let localTools: [LocalTool]
  public let checks: [ConnectorCheck]
  public let jobSearchUsesHouseholdKey: Bool
  public let doctor: DoctorGlance?
  var jobSearchHouseholdCanUse: Bool? = nil
  var dreamAllRun: DreamAllRunGlance? = nil

  static func decode(_ body: Data) -> ServicesWorkspace? {
    guard let data = ServiceEnvelope<Wire>.decode(body) else { return nil }
    return ServicesWorkspace(
      owner: data.viewer?.owner ?? true,
      ownerName: data.viewer?.ownerName ?? "the owner",
      computers: (data.workers?.rows ?? []).filter { $0.revoked?.on != true }.map { worker in
        Computer(id: worker.id, name: worker.name.flatMap { $0.isEmpty ? nil : $0 } ?? "A computer", online: worker.online?.on ?? false,
                 offered: worker.tools?.offered ?? [], on: worker.tools?.on ?? [], capabilities: worker.inventory?.capabilities ?? [])
      },
      localTools: data.localTools?.rows ?? [],
      checks: data.connectorChecks?.rows ?? [],
      jobSearchUsesHouseholdKey: data.outsideTools?.rows.first { $0.id == "job_search" }?.usingHouseholdKey ?? false,
      doctor: data.doctorSettings,
      jobSearchHouseholdCanUse: data.outsideTools?.rows.first { $0.id == "job_search" }?.householdCanUse,
      dreamAllRun: data.dreamAll?.run)
  }

  private struct Wire: Decodable {
    struct Viewer: Decodable { let owner: Bool?; let ownerName: String? }
    struct Worker: Decodable {
      struct Tools: Decodable { let offered: [String]?; let on: [String]? }
      struct Inventory: Decodable { let capabilities: [String]? }
      let id: String
      let name: String?
      let online: WireFlag?
      let revoked: WireFlag?
      let tools: Tools?
      let inventory: Inventory?
    }
    struct OutsideTool: Decodable { let id: String; let usingHouseholdKey: Bool?; let householdCanUse: Bool? }
    struct Present: Decodable { init(from decoder: Decoder) throws {} }
    let bots: Present
    let viewer: Viewer?
    let workers: Lenient<Worker>?
    let localTools: Lenient<LocalTool>?
    let connectorChecks: Lenient<ConnectorCheck>?
    let outsideTools: Lenient<OutsideTool>?
    let doctorSettings: DoctorGlance?
    let dreamAll: DreamAll?
    struct DreamAll: Decodable {
      let run: DreamAllRunGlance?
      init(from decoder: Decoder) throws {
        run = try? decoder.container(keyedBy: Keys.self).decodeIfPresent(DreamAllRunGlance.self, forKey: .run)
      }
      enum Keys: CodingKey { case run }
    }
  }
}

extension ServicesWorkspace {
  public struct ComputerTools: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let help: String
    public let value: String
  }

  public var computerTools: [ComputerTools] {
    computers.filter { !$0.offered.isEmpty }.map { computer in
      let names = computer.offered.map { computer.capabilities.contains("tool:\($0)") ? $0 : "\($0) (not found)" }
      let on = computer.offered.filter(computer.on.contains).count
      let value = on == computer.offered.count ? "All on" : on == 0 ? "None on" : "\(on) of \(computer.offered.count) on"
      return ComputerTools(id: computer.id, name: computer.name, help: names.joined(separator: ", "), value: value)
    }
  }

  var googleOnComputers: String {
    let able = computers.filter { $0.on.contains("gog") || $0.on.contains("gws") }
    let online = able.filter(\.online)
    if !online.isEmpty { return "On your computer: ready on \(online.map(\.name).joined(separator: ", "))" }
    if able.isEmpty { return "On your computer: not set up" }
    return "On your computer: \(able.map(\.name).joined(separator: ", ")) \(able.count == 1 ? "is" : "are") offline"
  }

  public func storageNotice(available: Bool, what: String = "keys") -> String? {
    if available { return nil }
    return owner
      ? "Botroom can’t save \(what) yet because the server has no secret to encrypt them with. Set BETTER_AUTH_SECRET to a random string of at least 16 characters in the server’s environment, then restart Botroom."
      : "\(ownerName) needs to finish setting up Botroom before it can save \(what)."
  }

  public func householdKey(_ what: String) -> (title: String, help: String) {
    ("Using \(ownerName)’s \(what)", "Your requests run on it and show in your usage. \(ownerName) sees how many calls and what they cost, never what you asked.")
  }
}

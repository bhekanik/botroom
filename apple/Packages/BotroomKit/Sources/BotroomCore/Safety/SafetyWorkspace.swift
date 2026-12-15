import Foundation

public struct SafetyBot: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let mine: Bool
  public let owner: String?
}

public struct SafetyComputer: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let access: String
  public var title: String { name.isEmpty ? "Unnamed computer" : name }
}

public struct FileGrant: Equatable, Hashable, Identifiable, Sendable {
  public let workerId: String
  public let botId: String
  public let workspaceId: String
  public let action: String
  public var id: String { "\(workerId):\(botId):\(workspaceId):\(action)" }
  public var title: String { "\(RuleWords.action(action)) in “\(workspaceId)”" }
  public var key: String { "\(RuleWords.action(action)) · \(workspaceId)" }
}

struct ComputerAudit: Equatable, Sendable {
  let id: Int
  let entry: AuditEntry
}

public struct BotSecret: Equatable, Sendable {
  public let label: String
  let botIds: [String]
  let allBots: Bool

  func reaches(_ botId: String, mine: Bool) -> Bool { botIds.contains(botId) || (allBots && mine) }
}

public struct SafetyWorkspace: Equatable, Sendable {
  public let owner: Bool
  public let ownerName: String?
  public let bots: [SafetyBot]
  public let policy: PolicySnapshot?
  public let fileGrants: [FileGrant]
  public let computers: [SafetyComputer]
  public let trustOn: Bool
  public let read: [ReadSource]
  let secrets: [BotSecret]
  let workers: [String: String]
  let hosts: [String: String]
  let computerAudit: [ComputerAudit]

  public struct ReadSource: Equatable, Identifiable, Sendable {
    public let name: String
    public let count: Int
    public var id: String { name }
    public var help: String { "\(count) \(count == 1 ? "item" : "items") · outside content, not instructions" }
  }

  var botNames: [String: String] { Dictionary(bots.map { ($0.id, $0.name) }) { first, _ in first } }
  public func bot(_ id: String?) -> SafetyBot? { id.flatMap { id in bots.first { $0.id == id } } }
  public var grantable: [SafetyBot] { bots.filter(\.mine) }
  public func name(of botId: String) -> String { botId == Capability.allBots ? GrantScope.account.words : bot(botId)?.name ?? "Unknown bot" }

  public func canManage(_ botId: String) -> Bool {
    if botId == Capability.allBots { return owner || bots.contains(where: \.mine) }
    return owner || bot(botId)?.mine == true
  }

  public func ownerOnly(_ botId: String) -> String { "Only \(bot(botId)?.owner ?? "the account that added this bot") can change this." }
  public func computerName(_ id: String) -> String? { workers[id] }
  public func host(ofBot botId: String) -> String? { hosts[botId] }
  public func secretLabels(forBot botId: String, mine: Bool) -> [String] { secrets.filter { $0.reaches(botId, mine: mine) }.map(\.label) }

  public func canChange(_ rule: PolicyRule) -> Bool { !rule.isCommand || owner || (rule.hosts != nil && rule.scope == "bot") }

  public func canEdit(_ rule: PolicyRule) -> Bool {
    guard !rule.isCommand, rule.isDescribed, let fields = policy?.action(rule.action)?.fields, rule.botId == nil || bot(rule.botId) != nil else { return false }
    let set = [("workspaceId", rule.workspaceId), ("path", rule.path), ("pathPrefix", rule.pathPrefix), ("resource", rule.resource)].filter { $0.1 != nil }.map(\.0)
    let pattern = [rule.program, rule.command, rule.hostPath].contains { $0 != nil } || rule.exact || rule.hosts != nil || rule.methods != nil
    return !pattern && Set(set).isSubset(of: fields)
  }
}

extension SafetyWorkspace {
  static func decode(_ body: Data) -> SafetyWorkspace? {
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any], data["bots"] is [Any] else { return nil }
    let viewer = data["viewer"] as? [String: Any]
    let owner = viewer?["owner"] as? Bool != false
    let bots = JSON.objects(data["bots"]).compactMap { row -> SafetyBot? in
      guard let id = JSON.string(row["id"]), let name = JSON.string(row["name"]) else { return nil }
      let access = row["access"] as? [String: Any]
      return SafetyBot(id: id, name: name, mine: access.map { $0["mine"] as? Bool ?? false } ?? owner, owner: JSON.string(access?["owner"]))
    }
    let workers = JSON.objects(data["workers"]).compactMap { row in JSON.string(row["id"]).map { (id: $0, row: row) } }
    let live = workers.filter { !(($0.row["revoked"] as? Bool) ?? ((JSON.number($0.row["revoked"]) ?? 0) != 0)) }
    var counts: [(String, Int)] = []
    let trust = data["trust"] as? [String: Any]
    for name in JSON.objects((trust?["labels"] as? [String: Any])?["sources"]).compactMap({ JSON.string($0["name"]) }) {
      if let index = counts.firstIndex(where: { $0.0 == name }) { counts[index].1 += 1 } else { counts.append((name, 1)) }
    }
    let hosts = (data["botComputers"] as? [String: Any] ?? [:]).compactMapValues { value -> String? in
      let row = value as? [String: Any]
      return JSON.string(row?["state"]) == "none" ? nil : JSON.string(row?["host"])
    }
    return SafetyWorkspace(
      owner: owner, ownerName: JSON.string(viewer?["ownerName"]), bots: bots, policy: PolicySnapshot(data["policy"]),
      fileGrants: JSON.objects((data["access"] as? [String: Any])?["fileGrants"]).compactMap { row in
        guard let worker = JSON.string(row["workerId"]), let bot = JSON.string(row["botId"]), let workspace = JSON.string(row["workspaceId"]), let action = JSON.string(row["action"]) else { return nil }
        return FileGrant(workerId: worker, botId: bot, workspaceId: workspace, action: action)
      },
      computers: live.map { SafetyComputer(id: $0.id, name: JSON.string($0.row["name"]) ?? "", access: JSON.string($0.row["access"]) ?? "off") },
      trustOn: trust?["enabled"] as? Bool == true, read: counts.map { ReadSource(name: $0.0, count: $0.1) },
      secrets: JSON.objects(data["secrets"]).compactMap { row in
        JSON.string(row["label"]).map { BotSecret(label: $0, botIds: JSON.strings(row["botIds"]), allBots: row["allBots"] as? Bool ?? false) }
      },
      workers: Dictionary(workers.map { ($0.id, JSON.string($0.row["name"]) ?? "") }) { first, _ in first }, hosts: hosts,
      computerAudit: JSON.objects(data["computerAudit"]).compactMap { row in
        guard let id = JSON.count(row["id"]) else { return nil }
        let text = [AuditEntry.decided(JSON.string(row["decision"]) ?? ""), JSON.string(row["workerName"])].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        return ComputerAudit(id: id, entry: AuditEntry(id: "computer:\(id)", kind: .computers, at: JSON.date(row["created"]), botId: JSON.string(row["botId"]), text: text,
                                                      exact: JSON.string(row["command"]), raw: JSON.string(row["jobId"]).map { ["Job: \($0)"] } ?? []))
      })
  }

  static func reply(_ http: any HTTPClient, address: BotroomAddress, cookie: String, chatId: String? = nil) async -> PreferenceReply<SafetyWorkspace> {
    let chat = chatId.map { "&chat=\(CommandClient.part($0))" } ?? ""
    return await PreferenceRequest(path: "/api/v1/workspace?transcript=none\(chat)")
      .reply(http, address: address, cookie: cookie, unreadable: "Couldn’t load Safety.", decode: decode)
  }
}

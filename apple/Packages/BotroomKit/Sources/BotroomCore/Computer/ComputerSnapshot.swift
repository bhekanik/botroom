import Foundation

public struct CloudJob: Equatable, Identifiable, Sendable {
  public let id: String
  public let owner: Bool
  public let state: String
  public let view: Bool
  public let heldByYou: Bool
  public let controlSince: Double?
  public let controlExpiresAt: Double?
  public let needsYou: Bool
  public let needsReason: String?
  public let needsHost: String?
  let requestId: String

  public var isActive: Bool { !ComputerJob.terminal.contains(state) }

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), let state = row["state"] as? String else { return nil }
    self.id = id; self.state = state
    owner = row["owner"] as? Bool ?? false
    view = row["view"] as? Bool ?? false
    heldByYou = row["heldByYou"] as? Bool ?? false
    controlSince = JSON.number(row["controlSince"])
    controlExpiresAt = JSON.number(row["controlExpiresAt"])
    needsYou = row["needsYou"] as? Bool ?? false
    needsReason = JSON.string(row["needsReason"])
    needsHost = JSON.string(row["needsHost"])
    requestId = row["requestId"] as? String ?? ""
  }
}

public struct ComputerPicture: Equatable, Sendable {
  public let version: Int?
  public let line: String?
  public let waiting: Bool
}

public struct CloudComputer: Equatable, Sendable {
  public let jobs: [CloudJob]
  public let notice: String
  public let sandboxRefused: Bool
  public let picture: ComputerPicture?
  let persistent: Bool
  let usedMs: Double?
  let limitMs: Double?

  public var mine: CloudJob? { jobs.first { $0.owner && $0.isActive } }
  public var bots: CloudJob? { jobs.first { !$0.owner && ["leased", "waiting_controller"].contains($0.state) } }
  public var leased: CloudJob? { mine.flatMap { $0.state == "leased" ? $0 : nil } }
  public var held: CloudJob? { bots.flatMap { $0.heldByYou ? $0 : nil } }
  public var controlled: CloudJob? { leased ?? held }

  public var budget: String? {
    let used = String(format: "%.1f", locale: Locale(identifier: "en"), (usedMs ?? 0) / 60_000)
    if persistent { return "\(used) minutes used" }
    guard let limitMs, limitMs > 0 else { return nil }
    return "\(used) of \(String(format: "%.0f", locale: Locale(identifier: "en"), limitMs / 60_000)) minutes used"
  }

  public func caption(botName: String, hasPicture: Bool) -> String? {
    guard let picture else { return nil }
    var words: [String] = []
    if bots != nil { if let line = picture.line { words.append("\(botName) is \(line)") } }
    else if hasPicture { words.append("This is what \(botName) last saw") }
    if bots?.needsYou != true, picture.waiting { words.append("Waiting for you") }
    return words.isEmpty ? nil : words.joined(separator: " · ")
  }

  init?(_ value: Any?, botId: String) {
    guard let row = value as? [String: Any], row["enabled"] as? Bool == true else { return nil }
    jobs = JSON.objects(row["jobs"]).compactMap(CloudJob.init)
    notice = row["notice"] as? String ?? ""
    persistent = row["persistent"] as? Bool ?? false
    let budget = row["budget"] as? [String: Any]
    usedMs = JSON.number(budget?["usedMs"])
    limitMs = JSON.number(budget?["limitMs"])
    let mine = JSON.objects(row["computers"]).filter { $0["botId"] as? String == botId }
    sandboxRefused = mine.contains { $0["state"] as? String == "running" && $0["sandbox"] as? String == "refused" }
    let shown = mine.filter { $0["still"] is [String: Any] }
      .enumerated().sorted { a, b in
        let (x, y) = (JSON.number(a.element["lastActivity"]) ?? 0, JSON.number(b.element["lastActivity"]) ?? 0)
        return x == y ? a.offset < b.offset : x > y
      }
      .compactMap { $0.element["still"] as? [String: Any] }
    picture = (shown.first { JSON.count($0["version"]) != nil } ?? shown.first).map {
      ComputerPicture(version: JSON.count($0["version"]), line: JSON.string($0["line"]), waiting: $0["waiting"] as? Bool ?? false)
    }
  }
}

public struct ComputerSnapshot: Equatable, Sendable {
  public let chatId: String?
  public let mine: Bool
  public let cloud: CloudComputer?
  public let computers: [PairedComputer]
  let jobs: [ComputerJob]
  let files: [String: [String]]

  public var active: [ComputerJob] { jobs.filter(\.isActive) }
  public var recent: [ComputerJob] { Array(jobs.filter { !$0.isActive }.prefix(10)) }
  public var idle: Bool { active.isEmpty && recent.isEmpty && cloud == nil }
  public func detail(of job: ComputerJob) -> String { job.detail(files[job.id] ?? []) }

  static func decode(_ body: Data, botId: String, chatId: String?) -> ComputerSnapshot? {
    guard let data = PanelAccess.data(body), data["bots"] is [Any] else { return nil }
    var files: [String: [String]] = [:]
    for row in JSON.objects(data["artifacts"]) {
      if let job = JSON.string(row["jobId"]), let name = JSON.string(row["name"]) { files[job, default: []].append(name) }
    }
    return ComputerSnapshot(chatId: chatId, mine: PanelOwner.mine(data, botId: botId), cloud: CloudComputer(data["cloud"], botId: botId),
                            computers: JSON.objects(data["workers"]).compactMap(PairedComputer.init),
                            jobs: chatId.map { chat in JSON.objects(data["jobs"]).compactMap(ComputerJob.init).filter { $0.chatId == chat } } ?? [], files: files)
  }
}

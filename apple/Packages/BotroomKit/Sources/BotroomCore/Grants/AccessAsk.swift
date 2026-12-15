import Foundation

public struct TrustRow: Equatable, Sendable {
  public let name: String
  public let words: String

  public init(name: String, words: String) {
    self.name = name
    self.words = words
  }
}

public struct AccessAsk: Equatable, Sendable {
  public enum Change: Equatable, Sendable {
    case files(computer: String, workspace: String, action: String)
    case budget(minutes: Int, before: Int?)
  }

  public let bot: TrustBot
  public let change: Change
  public let preview: String
  public let exact: String

  public var rows: [TrustRow] {
    switch change {
    case .files(let computer, let workspace, let action):
      [TrustRow(name: "Bot", words: bot.name), TrustRow(name: "Computer", words: computer), TrustRow(name: "Workspace", words: workspace), TrustRow(name: "Action", words: "\(action.prefix(1).uppercased())\(action.dropFirst()) files")]
    case .budget(let minutes, let before):
      [TrustRow(name: "Limit", words: "\(minutes) minutes a month")] + (before.map { [TrustRow(name: "Before", words: "\($0) minutes a month")] } ?? [])
    }
  }

  init?(payload: [String: Any], chatId: Any?, trust: TrustContext) {
    guard JSON.string(payload["kind"]) == "access", TrustShape.only(payload, ["kind", "access", "chatId", "preview", "before", "labels"]),
          let preview = JSON.string(payload["preview"]), TrustShape.isShown(preview), let access = payload["access"] as? [String: Any],
          let bot = trust.bot(access["botId"], chatId: chatId) else { return nil }
    switch JSON.string(access["kind"]) {
    case "worker_file":
      guard TrustShape.only(access, ["kind", "workerId", "workspaceId", "action", "botId"]), payload["before"] == nil,
            let computer = JSON.string(access["workerId"]).flatMap({ trust.workers[$0] }),
            let workspace = JSON.string(access["workspaceId"]), TrustShape.isShown(workspace),
            let action = JSON.string(access["action"]), ["read", "write", "list"].contains(action) else { return nil }
      change = .files(computer: computer, workspace: workspace, action: action)
    case "cloud_budget":
      guard TrustShape.only(access, ["kind", "minutes", "botId"]), let minutes = JSON.count(access["minutes"]), minutes > 0 else { return nil }
      if payload["before"] != nil { guard JSON.count(payload["before"]) != nil else { return nil } }
      change = .budget(minutes: minutes, before: JSON.count(payload["before"]))
    default: return nil
    }
    self.bot = bot
    self.preview = preview
    exact = DecisionCardParser.prettyArguments(payload)
  }

  public static let title = "Change this access?"
  public static let help = "An exact queued action. Nothing has started for this review."
}

public struct SecretFillAsk: Equatable, Sendable {
  public let bot: TrustBot
  public let label: String
  public let credential: String
  public let host: String
  public let target: String
  public let exact: String

  public var title: String { "Fill “\(label)” on \(host)?" }
  public var rows: [TrustRow] {
    [TrustRow(name: "Bot", words: bot.name), TrustRow(name: "Secret", words: credential), TrustRow(name: "Site", words: host), TrustRow(name: "Field", words: target)]
  }

  public var words: String {
    "\(bot.name) wants to fill your saved secret “\(credential)” into a field on \(host). The page receives the value; \(bot.name) never sees it."
  }

  init?(payload: [String: Any], chatId: Any?, trust: TrustContext) {
    guard JSON.string(payload["kind"]) == "secret_fill",
          TrustShape.only(payload, ["kind", "cloudJobId", "botId", "account", "credential", "host", "target", "label", "review", "labels"]),
          let bot = trust.bot(payload["botId"], chatId: chatId), let credential = JSON.string(payload["credential"]), TrustShape.isPlain(credential),
          let host = JSON.string(payload["host"]), TrustShape.isHost(host), let target = JSON.string(payload["target"]), TrustShape.isShown(target) else { return nil }
    let label = JSON.string(payload["label"]) ?? credential
    guard TrustShape.isShown(label) else { return nil }
    self.bot = bot
    self.label = label
    self.credential = credential
    self.host = host
    self.target = target
    exact = DecisionCardParser.prettyArguments(payload)
  }
}

public struct NarrowAsk: Equatable, Sendable {
  public static let workspaceLimit = 160
  public static let folderLimit = 1000

  public let bot: TrustBot
  public let question: String
  public let action: String
  public let path: String
  public let workspaceId: String?
  public let knownWorkspaces: [String]

  public var actionWords: String {
    switch action {
    case "read": "reading files"
    case "write": "writing files"
    case "list": "listing files"
    default: action
    }
  }

  public var words: String {
    "This adds a Deny rule for \(actionWords) for this bot only. It can’t grant access. You can remove it later in Settings → Safety."
  }

  init?(payload: [String: Any], chatId: Any?, trust: TrustContext) {
    guard JSON.string(payload["kind"]) == "narrowing", TrustShape.only(payload, ["kind", "action", "path", "workspaceId", "question", "labels"]),
          let bot = trust.bot(ofChat: chatId), let action = JSON.string(payload["action"]), ["read", "write", "list"].contains(action) else { return nil }
    if payload["path"] != nil { guard let path = JSON.string(payload["path"]), TrustShape.isShown(path) else { return nil } }
    if payload["workspaceId"] != nil { guard let workspace = JSON.string(payload["workspaceId"]), TrustShape.isShown(workspace) else { return nil } }
    let initialWorkspace = JSON.string(payload["workspaceId"])
    var workspaces: [String] = []
    if let initialWorkspace { workspaces.append(initialWorkspace) }
    let jobWorkspaces = trust.jobs.values
      .compactMap { ($0["input"] as? [String: Any]).flatMap { JSON.string($0["workspaceId"]) } }
      .filter { TrustShape.isShown($0) }
      .sorted()
    for workspace in jobWorkspaces where !workspaces.contains(workspace) { workspaces.append(workspace) }
    self.bot = bot
    self.action = action
    question = JSON.string(payload["question"]) ?? "Which folder should this stay inside?"
    path = JSON.string(payload["path"]) ?? ""
    workspaceId = initialWorkspace
    knownWorkspaces = workspaces
  }
}

public struct NarrowEntry: Equatable, Sendable {
  public var workspace: String
  public var folder: String

  public init(entry: String) {
    let parts = entry.components(separatedBy: "\n")
    workspace = parts.first ?? ""
    folder = parts.count > 1 ? parts[1] : ""
  }

  public var entry: String { "\(Self.line(workspace, NarrowAsk.workspaceLimit))\n\(Self.line(folder, NarrowAsk.folderLimit))" }
  public var isComplete: Bool { ![workspace, folder].contains { $0.trimmingCharacters(in: .whitespaces).isEmpty } }

  private static func line(_ text: String, _ limit: Int) -> String { QuestionAsk.limited(text.replacingOccurrences(of: "\n", with: " "), to: limit) }
}

import Foundation

public enum ComputerAccessLevel: String, CaseIterable, Identifiable, Sendable {
  case full, ask, off
  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .full: "Full access"
    case .ask: "Ask every time"
    case .off: "Off"
    }
  }

  public var help: String {
    switch self {
    case .full: "Bots can run anything you could in a terminal here. Auto-review still stops risky actions for you first."
    case .ask: "Bots can run anything you could in a terminal here, but every command waits for you."
    case .off: "Bots only use the folders and tools you chose for this computer."
    }
  }

  public static let boundary = "This computer has no hard egress boundary. Your approval is the boundary."
  public static let notEnabledLocally = "Its own setup hasn’t turned this on yet, so nothing runs until it does."
  public static let confirmMessage = "Bots will be able to do anything your account can on this computer: read and change your files, use your installed apps and sign-ins, and reach the internet. Auto-review stops actions that delete files, send messages, spend money, change passwords or settings, use sudo or install software, and asks you first. It reduces the risk; it can’t remove it."
  public static func confirmTitle(_ name: String) -> String { "Give bots full access to \(name)?" }
}

public struct ComputerPlan: Equatable, Sendable {
  public enum Agent: String, CaseIterable, Identifiable, Sendable {
    case codex, claude
    public var id: String { rawValue }
    public var label: String { self == .codex ? "Codex" : "Claude Code" }
    public var install: (label: String, url: URL) {
      self == .codex ? ("Install Codex", URL(string: "https://developers.openai.com/codex/cli")!) : ("Install Claude Code", URL(string: "https://code.claude.com/docs/en/setup")!)
    }
  }

  public enum Step: Int, CaseIterable, Sendable {
    case purpose, things, bots, command
    public var label: String {
      switch self {
      case .purpose: "Purpose"
      case .things: "What it may use"
      case .bots: "Bots"
      case .command: "Connect"
      }
    }
  }

  public var step = Step.purpose
  public var myThings = true
  public var hostComputers = false
  public var access = ComputerAccessLevel.ask
  public var folders = ""
  public var tools = ""
  public var agents: Set<Agent> = []
  public var askFirst = true
  public var custom: String?
  public var allBots = true
  public var chosen: Set<String> = []

  public init() {}

  public var steps: [Step] { myThings ? Step.allCases : [.purpose, .command] }
  public var place: String { "\((steps.firstIndex(of: step) ?? 0) + 1) of \(steps.count) · \(step.label)" }

  public var invalidNames: [String] { (Self.names(folders) + Self.names(tools)).filter { !Self.isName($0) } }
  public var invalidWords: String? {
    invalidNames.isEmpty ? nil : "Use letters, numbers, dots, dashes or underscores: \(invalidNames.joined(separator: ", "))"
  }

  public var generated: [String] { (myThings ? things : []) + (hostComputers ? ["computer:host"] : []) }
  public var capabilities: [String] { custom.map(Self.names) ?? generated }
  public var sentAccess: ComputerAccessLevel { myThings ? access : .off }
  public var choosesThings: Bool { access != .off || !(custom.map(Self.names) ?? things).isEmpty }

  public func botIds(_ bots: [String]) -> [String] { !myThings || allBots ? ["*"] : bots.filter(chosen.contains) }

  public func hint(_ bots: [String]) -> String? {
    switch step {
    case .purpose: !myThings && !hostComputers ? "Choose at least one." : nil
    case .things: choosesThings ? nil : "Choose at least one thing bots may use."
    case .bots: botIds(bots).isEmpty ? "Choose at least one bot." : nil
    case .command: nil
    }
  }

  public func canContinue(_ bots: [String]) -> Bool { hint(bots) == nil && (step != .things || invalidNames.isEmpty) }

  public mutating func next() {
    guard let at = steps.firstIndex(of: step), at + 1 < steps.count else { return }
    step = steps[at + 1]
  }

  public mutating func back() {
    guard let at = steps.firstIndex(of: step), at > 0 else { return }
    step = steps[at - 1]
  }

  public func details(_ bots: [String]) -> String {
    let ids = botIds(bots)
    return "Bots: \(ids.contains("*") ? "all bots" : String(ids.count))\nAccess: \(sentAccess.rawValue)\nCapabilities: \(capabilities.joined(separator: ", "))"
  }

  private var things: [String] {
    let chosenAgents = Agent.allCases.filter(agents.contains)
    var out = Self.names(folders).map { "workspace:\($0)" }
    out += Self.names(tools).flatMap { ["tool:\($0)", "auth:\($0)"] }
    out += chosenAgents.flatMap { ["engine:\($0.rawValue)", "auth:\($0.rawValue)"] }
    if askFirst, !chosenAgents.isEmpty { out.append("approval:native") }
    return Self.unique(out)
  }

  static func names(_ text: String) -> [String] { unique(text.split { $0.isWhitespace || $0 == "," }.map(String.init)) }
  private static func unique(_ list: [String]) -> [String] { list.reduce(into: []) { if !$0.contains($1) { $0.append($1) } } }
  private static func isName(_ text: String) -> Bool { text.range(of: "^[a-zA-Z0-9_.-]{1,120}$", options: .regularExpression) != nil }
}

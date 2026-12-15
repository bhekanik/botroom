import Foundation

public enum RuleWords {
  public static let decisions = ["allow", "ask", "deny"]

  public static func decision(_ decision: String) -> String {
    switch decision {
    case "allow": "Allow without asking"
    case "ask": "Always ask"
    case "deny": "Deny"
    default: decision
    }
  }

  public static func short(_ decision: String) -> String { decisions.contains(decision) ? Capability.sentence(decision) : decision }

  static let order = ["inspect", "preference", "memory", "bot_create", "delegate", "schedule", "file_read", "file_list", "file_write", "command", "native", "cloud",
                      "shell", "computer_run", "web_read", "connector_write", "connector_create", "home_control", "permission_proposal", "authority_proposal"]
  private static let actions = [
    "inspect": "Look something up in Botroom", "preference": "Change a preference", "memory": "Save to memory", "bot_create": "Create a bot",
    "delegate": "Message another bot", "schedule": "Set up a schedule", "file_read": "Read a file on a computer", "file_list": "List a folder on a computer",
    "file_write": "Change a file on a computer", "command": "Run a set-up tool on a computer", "native": "Use a coding agent on a computer", "cloud": "Use a bot computer",
    "shell": "Run a shell command", "computer_run": "Run a command on a computer", "web_read": "Read a web page", "connector_write": "Change something in an app",
    "connector_create": "Create something in an app", "home_control": "Control your home", "permission_proposal": "Suggest a permission", "authority_proposal": "Suggest access",
  ]

  public static func action(_ action: String) -> String { actions[action] ?? Capability.sentence(action.replacingOccurrences(of: "_", with: " ")) }
}

public enum ReviewWords {
  public static let title = "Auto-review"
  public static let help = "Before a bot runs a command on a computer with full access, Botroom checks it. Reading and ordinary work go ahead; risky actions wait for you here in the chat."
  public static let offHelp = "Off: commands on computers with full access run without a check, unless a rule below says to ask."
  public static let confirmOffTitle = "Turn off auto-review?"
  public static let confirmOffBody = "Commands on computers with full access will run without a check, including ones that delete files, send messages or spend money. Your “Always ask” rules still apply."
  public static let ownerOnly = "Only the workspace owner can change these."

  public static func removed(_ rule: PolicyRule, reviewOn: Bool) -> String {
    guard rule.isCommand, rule.decision != "deny" else { return "The built-in default applies again." }
    if rule.hosts != nil { return "Future requests to these hosts will ask again after outside content." }
    if rule.decision == "ask" { return reviewOn ? "Commands matching this will run without asking, unless auto-review stops them." : "Commands matching this will run without asking." }
    return reviewOn ? "Auto-review will check commands matching this again." : "Auto-review is off, so commands matching this still run without a check."
  }
}

public enum BoundaryWords {
  public static func access(_ level: String) -> String {
    switch level {
    case "full": "Full access"
    case "ask": "Ask every time"
    default: "Off"
    }
  }

  private static let boundaries = [
    "hard": "Bot computers here can open any public website over HTTPS without asking. Your network and this computer stay blocked.",
    "open": "Bot computers here reach the internet directly, and your network and this computer stay blocked. Its owner can turn on the egress proxy to list each connection in Safety.",
    "approval-only": "This computer has no hard egress boundary. Your approval is the boundary.",
    "sandbox-refused": "This bot’s browser runs without its own sandbox. The container is the boundary.",
    "bot-computer": "Botroom limits what this computer can reach. Commands you approve can still change files on it.",
  ]

  public static func help(_ boundary: ComputerBoundary?, now: Date = .now) -> String {
    let lines = boundary?.boundaries.compactMap { boundaries[$0] } ?? []
    return lines.isEmpty ? "Change its access level under Computers." : "\(lines.joined(separator: " ")) \(verified(boundary?.verifiedAt, now: now))"
  }

  static func verified(_ at: Date?, now: Date) -> String {
    guard let at else { return "Not verified yet." }
    let minutes = max(0, Int((now.timeIntervalSince(at) / 60).rounded()))
    if minutes < 1 { return "Verified just now." }
    if minutes < 60 { return "Verified \(minutes) min ago." }
    let hours = Int((Double(minutes) / 60).rounded())
    return hours < 24 ? "Verified \(hours) h ago." : "Verified \(Int((Double(hours) / 24).rounded())) d ago."
  }

  public static func own(host: String?, in computers: [ComputerBoundary]?) -> String? {
    guard let host, let boundaries = computers?.first(where: { $0.name == host })?.boundaries else { return nil }
    if boundaries.contains("hard") { return "Its own computer can open any public website without asking. Your network stays blocked." }
    return boundaries.contains("open") ? "Its own computer reaches the internet directly. Your network stays blocked." : nil
  }
}

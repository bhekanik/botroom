import Foundation

public struct DecisionCard: Identifiable, Equatable, Sendable {
  public enum Source: Equatable, Sendable { case policy, approval, question, setting, schedule, scheduleChange, skill, credential, rule, setup, other }

  public enum Status: Equatable, Sendable {
    case pending, approved, denied, expired, invalidated, cancelled, answered
    case other(String)

    init(_ raw: String) {
      switch raw {
      case "pending": self = .pending
      case "approved", "applied", "allowed", "saved": self = .approved
      case "denied", "rejected": self = .denied
      case "expired": self = .expired
      case "invalidated": self = .invalidated
      case "cancelled": self = .cancelled
      case "answered": self = .answered
      default: self = .other(raw)
      }
    }
  }

  public enum Content: Equatable, Sendable {
    case send(SendAsk)
    case command(CommandAsk)
    case tool(ToolAsk)
    case question(QuestionAsk)
    case timezone(TimezoneAsk)
    case settingChange(SettingChangeAsk)
    case schedule(ScheduleAsk)
    case scheduleChange(ScheduleChangeAsk)
    case skill(SkillAsk)
    case review(ReviewAsk)
    case sheet(SheetAsk)
    case plan(PlanAsk)
    case access(AccessAsk)
    case secretFill(SecretFillAsk)
    case narrow(NarrowAsk)
    case credential(CredentialAsk)
    case handOff(HandOffAsk)
    case rule(RuleAsk)
    case setup(SetupAsk)
    case blocked(String)
  }

  public let id: String
  public let source: Source
  public let rawId: String
  public let chatId: String?
  public let created: Date?
  public let deadline: Date?
  public let fingerprint: String
  public let revision: Int
  public var status: Status
  public let intent: String?
  public let content: Content

  public var isPending: Bool { status == .pending }

  public var isReadOnly: Bool {
    switch content {
    case .command(let ask): !ask.ownsComputer
    case .scheduleChange(let ask): !ask.canDecide
    case .blocked: true
    default: isOwnerOnlyBlocked
    }
  }

  public var isOwnerOnlyBlocked: Bool {
    switch content {
    case .send(let ask): ask.bot?.mine == false
    case .tool(let ask): ask.isOwnerOnly && ask.bot?.mine == false
    case .plan(let ask): !ask.bot.mine
    case .access(let ask): !ask.bot.mine
    case .secretFill(let ask): !ask.bot.mine
    case .narrow(let ask): !ask.bot.mine
    default: false
    }
  }
}

public struct SendAsk: Equatable, Sendable {
  public let from: String
  public let to: [String]
  public let cc: [String]
  public let bcc: [String]
  public let subject: String
  public let body: String
  public let read: [String]
  public let outcome: String?
  public let offer: GrantOffer?
  public let granted: Granted?
  public let bot: TrustBot?

  public init(from: String, to: [String], cc: [String], bcc: [String], subject: String, body: String, read: [String], outcome: String?,
              offer: GrantOffer? = nil, granted: Granted? = nil, bot: TrustBot? = nil) {
    self.from = from
    self.to = to
    self.cc = cc
    self.bcc = bcc
    self.subject = subject
    self.body = body
    self.read = read
    self.outcome = outcome
    self.offer = offer
    self.granted = granted
    self.bot = bot
  }

  public var isReviewable: Bool { !from.isEmpty && !to.isEmpty && !subject.isEmpty && !body.isEmpty }
  public var crossing: String { "send to \(to.joined(separator: ", "))" }
}

public struct CommandAsk: Equatable, Sendable {
  public let command: String
  public let folder: String?
  public let computer: String
  public let computerId: String?
  public let jobId: String?
  public let reason: String
  public let flagged: [String]
  public let offer: GrantOffer?
  public let granted: Granted?
  public let read: [String]
  public let privateData: Bool
  public let ownsComputer: Bool
  public let bot: TrustBot?
  public let always: ExactCommand?
  public let remembered: Bool
  public let ran: String?

  public var short: String { command.count > 80 ? String(command.prefix(79)) + "…" : command }
  public var crossing: String { offer?.crossing ?? "\(short) on \(computer)" }
}

public struct ToolAsk: Equatable, Sendable {
  public let tool: String
  public let words: String?
  public let destination: String?
  public let title: String?
  public let arguments: String
  public let reason: String
  public let offer: GrantOffer?
  public let granted: Granted?
  public let grantOnly: Bool
  public let outcome: String?
  public let read: [String]
  public let privateData: Bool
  public let grantWords: String?
  public let bot: TrustBot?
  public let isConnectionWrite: Bool

  public static let ownerOnlyTools: Set<String> = [
    "public_research",
    "gmail_send",
    "google_calendar_create_event",
    "google_sheets_update",
    "google_docs_create",
    "github_create_issue",
    "github_create_pull_request",
  ]

  public init(tool: String, words: String?, destination: String?, title: String?, arguments: String, reason: String, offer: GrantOffer?, granted: Granted?,
              grantOnly: Bool, outcome: String?, read: [String], privateData: Bool, grantWords: String?, bot: TrustBot?, isConnectionWrite: Bool = false) {
    self.tool = tool
    self.words = words
    self.destination = destination
    self.title = title
    self.arguments = arguments
    self.reason = reason
    self.offer = offer
    self.granted = granted
    self.grantOnly = grantOnly
    self.outcome = outcome
    self.read = read
    self.privateData = privateData
    self.grantWords = grantWords
    self.bot = bot
    self.isConnectionWrite = isConnectionWrite
  }

  public var isOwnerOnly: Bool { grantOnly || isConnectionWrite || Self.ownerOnlyTools.contains(tool) }

  public var grantCrossing: String {
    guard let offer, let grantWords else { return offer?.crossing ?? crossing }
    return "\(grantWords.prefix(1).lowercased())\(grantWords.dropFirst()) at \(offer.to)"
  }

  public var crossing: String { words ?? destination.map { "read from \($0)" } ?? "reach the web" }
}

public struct HandOffAsk: Equatable, Sendable {
  public let need: String
}

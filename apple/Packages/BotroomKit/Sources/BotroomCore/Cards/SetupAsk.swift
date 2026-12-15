import Foundation

public struct SetupAsk: Equatable, Sendable {
  public struct Question: Equatable, Sendable {
    public let key: String
    public let text: String
    public let options: [String]
  }

  public static let cardId = "setup"

  public let botId: String
  public let status: String
  public let step: Int
  public let question: Question?
  public let answers: [String: String]
  public let introduction: String
  public let introChatId: String?
  public let editorChatId: String?
  public let brief: String
  public let currentResponsibility: String
  public let currentRevision: Int
  public let conflict: Bool

  public var isActive: Bool { status == "active" }
  public var isPaused: Bool { status == "paused" }
  public var isAvailable: Bool { status == "available" }
  public var isUnfinished: Bool { isActive || isPaused || isAvailable }
  public var savedAnswer: String { question.map { answers[$0.key] ?? "" } ?? "" }

  func introduces(_ chatId: String) -> Bool { introChatId == chatId }
}

public enum SetupStep: Equatable, Sendable {
  case answer(String), skip, back, pause, resume, save, reconcile

  public var action: String {
    switch self {
    case .answer: "answer"
    case .skip: "skip"
    case .back: "back"
    case .pause: "pause"
    case .resume: "resume"
    case .save: "save"
    case .reconcile: "reconcile"
    }
  }

  var choice: CardAnswer.Choice {
    switch self {
    case .answer, .resume, .save, .reconcile: .yes
    case .back: .back
    case .skip, .pause: .no
    }
  }

  func landed(_ now: SetupAsk, revision: Int, from before: SetupAsk, at opened: Int) -> Bool {
    guard now.botId == before.botId, revision == opened + 1 else { return false }
    switch self {
    case .answer(let text):
      guard let key = before.question?.key else { return false }
      return now.isActive && now.step == before.step + 1 && now.answers[key] == text.trimmingCharacters(in: .whitespacesAndNewlines)
    case .skip: return now.isActive && now.step == before.step + 1 && before.question.map { now.answers[$0.key] == nil } ?? false
    case .back: return now.isActive && now.step == max(0, before.step - 1)
    case .pause: return now.isPaused
    case .resume: return now.isActive && now.step == before.step
    case .save: return now.status == "saved"
    case .reconcile: return now.isActive && !now.conflict
    }
  }
}

enum SetupCardParser {
  static func card(_ data: [String: Any]) -> DecisionCard? {
    guard let row = data["onboarding"] as? [String: Any], let botId = JSON.string(row["botId"]),
          PanelOwner.mine(data, botId: botId), let ask = ask(row), let revision = JSON.count(row["revision"]) else { return nil }
    return card(ask, revision: revision)
  }

  static func card(_ ask: SetupAsk, revision: Int) -> DecisionCard {
    DecisionCard(id: SetupAsk.cardId, source: .setup, rawId: ask.botId, chatId: nil, created: nil, deadline: nil, fingerprint: "",
                 revision: revision, status: ask.isActive ? .pending : .other(ask.status), intent: nil, content: .setup(ask))
  }

  static func receipt(_ row: [String: Any]) -> DecisionCard? {
    guard let ask = ask(row), let revision = JSON.count(row["revision"]) else { return nil }
    return card(ask, revision: revision)
  }

  static func ask(_ row: [String: Any]) -> SetupAsk? {
    guard let botId = JSON.string(row["botId"]), let status = JSON.string(row["status"]), let step = JSON.count(row["step"]),
          JSON.count(row["revision"]) != nil, let currentRevision = JSON.count(row["currentRevision"]),
          let conflict = row["conflict"] as? Bool, let answers = row["answers"] as? [String: Any] else { return nil }
    var question: SetupAsk.Question?
    if let asked = row["question"] as? [String: Any] {
      guard let key = JSON.string(asked["key"]), let text = JSON.string(asked["question"]) else { return nil }
      question = SetupAsk.Question(key: key, text: text, options: JSON.strings(asked["options"]))
    } else if !(row["question"] is NSNull) {
      return nil
    }
    return SetupAsk(botId: botId, status: status, step: step, question: question,
                    answers: answers.compactMapValues { $0 as? String }, introduction: row["introduction"] as? String ?? "",
                    introChatId: JSON.string(row["introChatId"]), editorChatId: JSON.string(row["editorChatId"]),
                    brief: row["brief"] as? String ?? "", currentResponsibility: row["currentResponsibility"] as? String ?? "",
                    currentRevision: currentRevision, conflict: conflict)
  }
}

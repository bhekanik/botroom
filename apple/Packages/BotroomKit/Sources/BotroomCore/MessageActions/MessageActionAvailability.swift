import Foundation

public enum MessageAction: String, CaseIterable, Sendable {
  case regenerate, edit, saveMemory, saveToLibrary, copyLink, regenerateWithModel
}

public struct ConversationAccess: Equatable, Sendable {
  public let canWrite: Bool
  public let ownsBot: Bool

  public init(canWrite: Bool, ownsBot: Bool) {
    self.canWrite = canWrite
    self.ownsBot = ownsBot
  }
}

public struct MessageReplacement: Equatable, Sendable {
  public let newer: MessageReference?

  public static func all(in messages: [TranscriptMessage]) -> [String: MessageReplacement] {
    var replaced: [String: Bool] = [:]
    for message in messages.reversed() where message.speaker == .person {
      if let run = message.retryOf { replaced[run] = replaced[run] == true || message.runId.flatMap { replaced[$0] } == true }
      if let run = message.editOf { replaced[run] = true }
    }
    guard !replaced.isEmpty else { return [:] }
    let shown = messages.filter { $0.output == nil && $0.failure == nil && !($0.speaker == .person && $0.retryOf != nil) }
    let superseded = Set(shown.filter { message in
      guard let edited = message.runId.flatMap({ replaced[$0] }) else { return false }
      return message.speaker == .bot || edited
    }.map(\.id))
    var newest: [TranscriptMessage.Speaker: MessageReference] = [:]
    var found: [String: MessageReplacement] = [:]
    for message in shown.reversed() {
      if superseded.contains(message.id) { found[message.id] = MessageReplacement(newer: newest[message.speaker]) }
      else { newest[message.speaker] = message.reference }
    }
    return found
  }
}

public struct CutReply: Equatable, Sendable {
  public let messageId: String
  public let runId: String
  public let ranOutOfTime: Bool
  public let canRetry: Bool

  static func of(_ chat: RunChat?, _ retry: RunRetry?, in messages: [TranscriptMessage]) -> CutReply? {
    guard let chat, chat.busy != true, let retry, retry.runId == chat.lastRunId, ["interrupted", "expired"].contains(chat.lastRunStatus ?? ""),
          let last = messages.last(where: { $0.output == nil && !($0.speaker == .person && $0.retryOf != nil) }), last.failure == nil else { return nil }
    return CutReply(messageId: last.id, runId: retry.runId, ranOutOfTime: chat.lastRunStatus == "expired", canRetry: retry.canRetry)
  }
}

public struct MessageActionAvailability: Equatable, Sendable {
  public let replacements: [String: MessageReplacement]
  public let latestReply: String?
  public let latestOwn: String?
  public let cut: CutReply?
  public let startedWork: Bool
  public let canWrite: Bool
  private let ownsBot: Bool
  private let answered: Bool
  private let ended: Bool
  private let hasOtherModels: Bool
  private let connected: Bool
  private let replacing: Bool
  private let saving: Bool

  public init(messages: [TranscriptMessage], chat: RunChat?, retry: RunRetry? = nil, access: ConversationAccess?, working: Bool, hasOtherModels: Bool,
              connected: Bool, replacing: Bool, saving: Bool) {
    replacements = MessageReplacement.all(in: messages)
    var reply: String?
    var own: String?
    var failed = false
    for message in messages.reversed() where message.output == nil && !(message.speaker == .person && message.retryOf != nil) {
      if message.failure != nil { failed = true }
      else if replacements[message.id] != nil { continue }
      else if message.speaker == .person { own = message.id; break }
      else if reply == nil, !failed { reply = message.id }
    }
    latestReply = reply
    latestOwn = own
    cut = working ? nil : CutReply.of(chat, retry, in: messages)
    startedWork = retry?.startedWork == true && retry?.runId == chat?.lastRunId
    canWrite = access?.canWrite ?? false
    ownsBot = access?.ownsBot ?? false
    let idle = chat.map { $0.busy != true } ?? false && !working
    answered = idle && chat?.lastRunStatus == "completed"
    ended = idle && ["completed", "failed"].contains(chat?.lastRunStatus ?? "")
    self.hasOtherModels = hasOtherModels
    self.connected = connected
    self.replacing = replacing
    self.saving = saving
  }

  public func offers(_ action: MessageAction, on message: TranscriptMessage) -> Bool {
    guard message.output == nil, message.failure == nil, replacements[message.id] == nil else { return false }
    let reply = message.speaker == .bot
    switch action {
    case .regenerate: return message.id == latestReply && message.runId != nil && answered && canWrite
    case .regenerateWithModel: return offers(.regenerate, on: message) && hasOtherModels
    case .edit: return message.id == latestOwn && message.runId != nil && ended && canWrite
    case .saveMemory: return reply && ownsBot
    case .saveToLibrary: return reply && canWrite
    case .copyLink: return reply
    }
  }

  public func enablesCard() -> Bool { connected && !saving }

  public func enables(_ action: MessageAction) -> Bool {
    switch action {
    case .regenerate, .regenerateWithModel, .edit: connected && !replacing
    case .saveToLibrary: connected && !saving
    case .saveMemory: connected
    case .copyLink: true
    }
  }
}

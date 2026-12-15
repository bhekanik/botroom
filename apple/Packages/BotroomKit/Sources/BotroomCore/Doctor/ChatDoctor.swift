import Foundation

public struct ChatDoctor: Equatable, Sendable, Decodable {
  public let status: String
  let attempts: Int
  let maxAttempts: Int
  let nextAt: Double?
  let reason: String?
  public let actionId: String?

  public init(status: String, attempts: Int, maxAttempts: Int, nextAt: Double?, reason: String?, actionId: String?) {
    self.status = status; self.attempts = attempts; self.maxAttempts = maxAttempts
    self.nextAt = nextAt; self.reason = reason; self.actionId = actionId
  }

  public func line(zone: String?, now: Date = .now) -> String? {
    switch status {
    case "waiting": nextAt.map { "Botroom will try again at \(DoctorWords.clock($0, zone: zone, now: now))" }
    case "retrying": "Botroom is trying again (\(attempts) of \(maxAttempts))"
    case "gave_up": reason == "exhausted" ? "Botroom tried \(attempts) times." : "Botroom stopped retrying: \(DoctorWords.why(reason))."
    case "not_retried": "Botroom didn’t retry: \(DoctorWords.why(reason))."
    default: nil
    }
  }

  public var skippable: Bool { status == "waiting" && actionId?.isEmpty == false }
}

public struct DoctorSkipState: Equatable, Sendable {
  public internal(set) var pending = false
  public internal(set) var problem: String?
  public init(pending: Bool = false, problem: String? = nil) { self.pending = pending; self.problem = problem }
}

extension RoomStore {
  public func skipDoctorRetry(botId: String) async {
    guard let context = conversationContext(forBot: botId), let chatId = context.chatId,
          let doctor = context.doctor, doctor.skippable, let actionId = doctor.actionId else { return }
    await services.doctor.skip(chatId: chatId, actionId: actionId) { [weak self] in
      guard let self, let read = await self.readConversationContext(botId: botId), read.chatId == chatId else { return .failed }
      return .read(read.doctor)
    }
  }
}

struct DoctorSkipped: Decodable, Sendable {
  let skipped: Bool

  static func decode(_ body: Data) -> DoctorSkipped? {
    guard let skipped = ServiceEnvelope<DoctorSkipped>.decode(body), skipped.skipped else { return nil }
    return skipped
  }
}

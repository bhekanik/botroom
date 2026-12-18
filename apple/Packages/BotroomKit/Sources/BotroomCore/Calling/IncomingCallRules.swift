import Foundation

public enum CallReason: String, Equatable, Sendable {
  case urgent
  case schedule
  case requestDone = "request_done"
  case requestNeedsYou = "request_needs_you"
  case botNeedsYou = "bot_needs_you"
  case userCall = "user_call"

  public var bannerTitle: String {
    switch self {
    case .urgent: "Urgent alert"
    case .schedule: "Scheduled check-in"
    case .requestDone: "Finished your request"
    case .requestNeedsYou, .botNeedsYou: "Needs your decision"
    case .userCall: "Voice call"
    }
  }

  public var isUrgent: Bool {
    self == .urgent || self == .requestNeedsYou || self == .botNeedsYou
  }
}

public struct CallContext: Equatable, Sendable {
  public let trigger: CallReason?
  public let reason: String?
  public let connectedAt: Date?

  public init(trigger: CallReason? = nil, reason: String? = nil, connectedAt: Date? = nil) {
    self.trigger = trigger
    self.reason = reason?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true ? nil : reason?.trimmingCharacters(in: .whitespacesAndNewlines)
    self.connectedAt = connectedAt
  }

  public var summary: String? {
    let base = trigger?.bannerTitle
    switch (base, reason) {
    case (let title?, let detail?) where title != detail: return "\(title) · \(detail)"
    case (let title?, nil): return title
    case (nil, let detail?): return detail
    case (let title?, _): return title
    case (nil, nil): return nil
    }
  }
}

public enum CallClock {
  public static func elapsed(since start: Date, now: Date = Date()) -> String {
    let total = max(0, Int(now.timeIntervalSince(start)))
    let hours = total / 3600
    let minutes = (total % 3600) / 60
    let seconds = total % 60
    if hours > 0 {
      return String(format: "%d:%02d:%02d", hours, minutes, seconds)
    }
    return String(format: "%d:%02d", minutes, seconds)
  }
}

public enum CallPhase: Equatable, Sendable {
  case idle
  case incoming(callId: String, botName: String)
  case outgoing(callId: String?, botId: String, botName: String)
  case answering(callId: String, botName: String)
  case awaitingUnlock(callId: String, botId: String, botName: String, chatId: String)
  case connected(callId: String, botId: String, botName: String, chatId: String)

  public var callId: String? {
    switch self {
    case .idle: nil
    case .incoming(let id, _), .answering(let id, _), .awaitingUnlock(let id, _, _, _), .connected(let id, _, _, _): id
    case .outgoing(let id, _, _): id
    }
  }

  public var isLive: Bool { self != .idle }
}

public enum IncomingCallRules {
  public static let maxRingSeconds: TimeInterval = 40

  public enum SkipReason: Equatable, Sendable {
    case invalid
    case expired
    case duplicate
    case busy
  }

  public enum Decision: Equatable, Sendable {
    case ring(VoipCallPush)
    case reportAndEnd(SkipReason)
  }

  public static func decide(
    push: VoipCallPush?,
    now: Date,
    phase: CallPhase,
    handledCallIds: Set<String>
  ) -> Decision {
    guard let push else { return .reportAndEnd(.invalid) }
    if push.expiresAt <= now { return .reportAndEnd(.expired) }
    if handledCallIds.contains(push.callId) || phase.callId == push.callId {
      return .reportAndEnd(.duplicate)
    }
    if phase.isLive { return .reportAndEnd(.busy) }
    return .ring(push)
  }

  public static func ringDuration(for push: VoipCallPush, now: Date) -> TimeInterval {
    let remaining = push.expiresAt.timeIntervalSince(now)
    return max(1, min(maxRingSeconds, remaining))
  }

  public static func shouldHoldForUnlock(deviceUnlocked: Bool, appLockEnabled: Bool) -> Bool {
    appLockEnabled && !deviceUnlocked
  }
}

public struct CallStateMachine: Equatable, Sendable {
  public private(set) var phase: CallPhase = .idle

  public init() {}

  @discardableResult
  public mutating func incomingReported(callId: String, botName: String) -> Bool {
    guard phase == .idle else { return false }
    phase = .incoming(callId: callId, botName: botName)
    return true
  }

  @discardableResult
  public mutating func startOutgoing(botId: String, botName: String) -> Bool {
    guard phase == .idle else { return false }
    phase = .outgoing(callId: nil, botId: botId, botName: botName)
    return true
  }

  @discardableResult
  public mutating func outgoingAdmitted(callId: String, chatId: String) -> Bool {
    guard case .outgoing(_, let botId, let botName) = phase else { return false }
    phase = .connected(callId: callId, botId: botId, botName: botName, chatId: chatId)
    return true
  }

  @discardableResult
  public mutating func answerRequested() -> Bool {
    guard case .incoming(let callId, let botName) = phase else { return false }
    phase = .answering(callId: callId, botName: botName)
    return true
  }

  @discardableResult
  public mutating func answerAccepted(botId: String, chatId: String, unlocked: Bool) -> Bool {
    guard case .answering(let callId, let botName) = phase else { return false }
    phase = unlocked
      ? .connected(callId: callId, botId: botId, botName: botName, chatId: chatId)
      : .awaitingUnlock(callId: callId, botId: botId, botName: botName, chatId: chatId)
    return true
  }

  @discardableResult
  public mutating func deviceUnlocked() -> Bool {
    guard case .awaitingUnlock(let callId, let botId, let botName, let chatId) = phase else { return false }
    phase = .connected(callId: callId, botId: botId, botName: botName, chatId: chatId)
    return true
  }

  public mutating func reset() {
    phase = .idle
  }
}

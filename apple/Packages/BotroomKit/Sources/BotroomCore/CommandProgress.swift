import Foundation

enum CommandEvent: Equatable, Sendable, CaseIterable {
  case posted
  case receiptSeen
  case notAdmitted
  case answerLost
  case closed
}

enum CommandProgress {
  static func next(kind: PendingOperation.Kind, from state: PendingOperation.State, _ event: CommandEvent) -> PendingOperation.State? {
    switch event {
    case .posted:
      if postsAgainFromAnyState(kind) { return .sent }
      switch state {
      case .recorded, .notAccepted: return .sent
      case .sent, .accepted, .unknown, .settled: return nil
      }
    case .receiptSeen:
      switch state {
      case .recorded, .sent, .unknown, .accepted, .notAccepted: return .accepted
      case .settled: return nil
      }
    case .notAdmitted:
      switch state {
      case .recorded, .sent, .unknown, .accepted, .notAccepted: return .notAccepted
      case .settled: return nil
      }
    case .answerLost:
      switch state {
      case .recorded, .sent, .unknown, .notAccepted: return .unknown
      case .accepted, .settled: return nil
      }
    case .closed:
      switch state {
      case .recorded, .sent, .accepted, .unknown, .notAccepted: return .settled
      case .settled: return nil
      }
    }
  }

  static func postsAgainFromAnyState(_ kind: PendingOperation.Kind) -> Bool {
    switch kind {
    case .runStop, .messageReaction, .groupMessageReaction: true
    case .chatSubmit, .chatRetry: false
    }
  }

  static func blocksSending(_ state: PendingOperation.State) -> Bool {
    switch state {
    case .recorded, .sent, .unknown: true
    case .accepted, .notAccepted, .settled: false
    }
  }

  static func isRecoverable(_ state: PendingOperation.State) -> Bool {
    switch state {
    case .unknown, .notAccepted: true
    case .recorded, .sent, .accepted, .settled: false
    }
  }

  static let wireGrace: TimeInterval = 35

  enum Recovery: Equatable, Sendable {
    case waitForWire(seconds: TimeInterval)
    case offerStopCheck
    case readOperation
    case leave
  }

  static func recovery(kind: PendingOperation.Kind, state: PendingOperation.State, lastAttemptAt: Date?, now: Date) -> Recovery {
    if let attempt = lastAttemptAt, state == .sent || state == .unknown, now.timeIntervalSince(attempt) < wireGrace {
      return .waitForWire(seconds: wireGrace - now.timeIntervalSince(attempt))
    }
    switch kind {
    case .runStop: return state == .sent || state == .unknown ? .offerStopCheck : .leave
    case .chatSubmit: return state == .notAccepted ? .leave : .readOperation
    case .chatRetry, .messageReaction, .groupMessageReaction: return .leave
    }
  }

  struct SendGate: Equatable, Sendable {
    var usable: Bool
    var connected: Bool
    var busy: Bool
    var retryBusy: Bool
    var retryAwaitingRun: Bool
    var retryPending: Bool
    var recovering: Bool
    var hasUnresolvedSubmit: Bool
    var rateLimited: Bool

    var allowsSend: Bool {
      usable && connected && !busy && !retryBusy && !retryAwaitingRun && !retryPending && !recovering && !hasUnresolvedSubmit && !rateLimited
    }
  }

  struct StopGate: Equatable, Sendable {
    var busy: Bool
    var recovering: Bool
    var retryBusy: Bool
    var retryAwaitingRun: Bool
    var hasUnknownSubmit: Bool
    var hasRun: Bool

    var allowsStop: Bool { !busy && !recovering && !retryBusy && !retryAwaitingRun && !hasUnknownSubmit && hasRun }
  }
}

extension PendingOperation {
  @discardableResult
  mutating func advance(_ event: CommandEvent) -> Bool {
    guard let next = CommandProgress.next(kind: kind, from: state, event) else { return false }
    state = next
    return true
  }
}

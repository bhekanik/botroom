import Foundation

enum ReplyRetryState: Equatable, Sendable {
  case idle
  case awaitingRun
  case posting(PendingOperation)
  case unresolved(PendingOperation)
  case checking(PendingOperation)

  var pending: PendingOperation? {
    switch self {
    case .posting(let entry), .unresolved(let entry), .checking(let entry): entry
    case .idle, .awaitingRun: nil
    }
  }
  var isBusy: Bool {
    switch self {
    case .posting, .checking: true
    case .idle, .awaitingRun, .unresolved: false
    }
  }
}

enum ReplyRetryEvent: Equatable, Sendable {
  case restored(pending: PendingOperation?, awaitingRun: Bool)
  case retryStarted(PendingOperation)
  case repostStarted(PendingOperation)
  case ledgerWriteFailed
  case answered(ReplyRetryResult)
  case answerDiscarded
  case checkStarted
  case checkFoundRetry(inputHasRunId: Bool)
  case checkEnded
  case transcriptShowedRetry(inputHasRunId: Bool)
  case conversationMovedOn
  case abandoned
}

enum ReplyRetryEffect: Equatable, Sendable {
  case settleLedger(errorCode: String)
  case rememberRetriedFailure
  case markLedgerUnknown
  case endSignIn
}

struct ReplyRetryStep: Equatable, Sendable {
  var state: ReplyRetryState
  var result: ReplyRetryResult?
  var effects: [ReplyRetryEffect] = []
}

enum ReplyRetryRefusal: Equatable, Sendable {
  case notAllowedNow
  case heldWhileInFlight
  case nothingToConfirm
}

enum ReplyRetryTransition: Equatable, Sendable {
  case applied(ReplyRetryStep)
  case refused(ReplyRetryRefusal)
}

enum ReplyRetryMachine {
  static func transition(_ state: ReplyRetryState, _ event: ReplyRetryEvent) -> ReplyRetryTransition {
    switch event {
    case .restored(let pending, let awaitingRun):
      if let pending { return .applied(ReplyRetryStep(state: .unresolved(pending), result: .unknown)) }
      return .applied(ReplyRetryStep(state: awaitingRun ? .awaitingRun : .idle))

    case .retryStarted(let entry):
      guard case .idle = state else { return .refused(.notAllowedNow) }
      return .applied(ReplyRetryStep(state: .posting(entry)))

    case .repostStarted(let entry):
      guard case .unresolved = state else { return .refused(.notAllowedNow) }
      return .applied(ReplyRetryStep(state: .posting(entry)))

    case .ledgerWriteFailed:
      guard case .idle = state else { return .refused(.notAllowedNow) }
      return .applied(ReplyRetryStep(state: .idle, result: .refused("")))

    case .answered(let answer):
      guard case .posting(let entry) = state else { return .refused(.notAllowedNow) }
      switch answer {
      case .accepted:
        return .applied(ReplyRetryStep(state: .awaitingRun, result: .accepted, effects: [.rememberRetriedFailure, .settleLedger(errorCode: "accepted")]))
      case .replayed:
        return .applied(ReplyRetryStep(state: .idle, result: .accepted, effects: [.rememberRetriedFailure, .settleLedger(errorCode: "accepted")]))
      case .refused:
        return .applied(ReplyRetryStep(state: .idle, result: answer, effects: [.settleLedger(errorCode: "refused")]))
      case .unknown:
        return .applied(ReplyRetryStep(state: .unresolved(entry), result: answer, effects: [.markLedgerUnknown]))
      case .signedOut:
        return .applied(ReplyRetryStep(state: .unresolved(entry), result: answer, effects: [.endSignIn]))
      }

    case .answerDiscarded:
      guard case .posting(let entry) = state else { return .refused(.notAllowedNow) }
      return .applied(ReplyRetryStep(state: .unresolved(entry)))

    case .checkStarted:
      guard case .unresolved(let entry) = state else { return .refused(.notAllowedNow) }
      return .applied(ReplyRetryStep(state: .checking(entry)))

    case .checkEnded:
      guard case .checking(let entry) = state else { return .refused(.notAllowedNow) }
      return .applied(ReplyRetryStep(state: .unresolved(entry)))

    case .checkFoundRetry(let hasRunId):
      guard case .checking = state else { return .refused(.notAllowedNow) }
      return .applied(confirmed(hasRunId, settling: true))

    case .transcriptShowedRetry(let hasRunId):
      switch state {
      case .unresolved: return .applied(confirmed(hasRunId, settling: true))
      case .awaitingRun: return .applied(confirmed(hasRunId, settling: false))
      case .posting, .checking: return .refused(.heldWhileInFlight)
      case .idle: return .refused(.nothingToConfirm)
      }

    case .conversationMovedOn:
      guard case .awaitingRun = state else { return .refused(.nothingToConfirm) }
      return .applied(ReplyRetryStep(state: .idle))

    case .abandoned:
      guard case .unresolved = state else { return .refused(.notAllowedNow) }
      return .applied(ReplyRetryStep(state: .idle, effects: [.settleLedger(errorCode: "abandoned")]))
    }
  }

  private static func confirmed(_ hasRunId: Bool, settling: Bool) -> ReplyRetryStep {
    ReplyRetryStep(state: hasRunId ? .idle : .awaitingRun, result: .accepted,
                   effects: settling ? [.rememberRetriedFailure, .settleLedger(errorCode: "accepted")] : [])
  }

  static func canStartRetry(_ state: ReplyRetryState) -> Bool {
    if case .idle = state { return true }
    return false
  }
}

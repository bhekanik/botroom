import Foundation

struct RoomLiveState: Equatable, Sendable {
  enum Lifecycle: Equatable, Sendable {
    case active
    case stopped
  }
  enum Stream: Equatable, Sendable {
    case closed
    case live
    case down
  }
  enum Baseline: Equatable, Sendable {
    case pending
    case established
  }

  var lifecycle: Lifecycle = .active
  var stream: Stream = .closed
  var baseline: Baseline = .pending
  var snapshotStartedAt: ContinuousClock.Instant?

  var isStopped: Bool { lifecycle == .stopped }
  var isStreamDown: Bool { stream == .down }
  var isStreaming: Bool { stream == .live && lifecycle == .active }
  var hasFreshSnapshot: Bool { snapshotStartedAt != nil && lifecycle == .active }
  var holdsActivityTransitions: Bool { baseline == .pending || stream == .down }
}

enum RoomLiveEvent: Equatable, Sendable {
  case started
  case stopped
  case sessionEnded
  case streamOpened
  case streamDropped
  case arrivalsCleared
  case snapshotApplied(readStarted: ContinuousClock.Instant)
}

enum RoomLiveMachine {
  static func transition(_ state: RoomLiveState, _ event: RoomLiveEvent) -> RoomLiveState {
    var next = state
    switch event {
    case .started:
      next.lifecycle = .active
    case .stopped:
      next.lifecycle = .stopped
      next.snapshotStartedAt = nil
      next.baseline = .pending
      next.stream = .closed
    case .sessionEnded:
      next.lifecycle = .stopped
      next.snapshotStartedAt = nil
      next.baseline = .pending
    case .streamOpened:
      next.stream = .live
      next.baseline = .pending
    case .streamDropped:
      next.stream = .down
      next.baseline = .pending
    case .arrivalsCleared:
      next.baseline = .pending
    case .snapshotApplied(let readStarted):
      next.baseline = .established
      next.snapshotStartedAt = readStarted
    }
    return next
  }
}

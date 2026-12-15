public enum ActivityState: String, CaseIterable, Sendable {
  case idle, thinking, writing, working, waiting
  case needsYou = "needs-you"
  case done, failed, offline, dreaming

  public init(server: String?) {
    self = server == "helping" ? .working : server.flatMap(ActivityState.init(rawValue:)) ?? .idle
  }

  public var pose: (engine: EngineState, expression: Expression) {
    switch self {
    case .idle: (.idle, .rest)
    case .thinking: (.thinking, .up)
    case .writing: (.writing, .down)
    case .working: (.working, .focus)
    case .waiting: (.loading, .bored)
    case .needsYou: (.listening, .plead)
    case .done: (.happy, .happy)
    case .failed: (.sad, .sad)
    case .offline: (.poweringDown, .closed)
    case .dreaming: (.sleeping, .asleep)
    }
  }

  public static let doneMs = 1800.0

  public func pose(voice: VoicePose?) -> (engine: EngineState, expression: Expression) {
    guard let voice, self != .needsYou, self != .failed else { return pose }
    return voice.pose
  }
  public static let greetMs = 1100.0
}

public enum VoicePose: String, Sendable {
  case listening, speaking

  public var pose: (engine: EngineState, expression: Expression) {
    switch self {
    case .listening: (.listening, .wide)
    case .speaking: (.humming, .rest)
    }
  }
}

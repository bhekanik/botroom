import Foundation

public struct SilenceOptions: Equatable, Sendable {
  public var speechLevel = 0.12
  public var quietLevel = 0.07
  public var silenceMs = 1400.0
  public var minSpeechMs = 250.0
  public var noSpeechMs = 30_000.0

  public init() {}

  static let speech: SilenceOptions = {
    var options = SilenceOptions()
    options.speechLevel = 0.6
    options.quietLevel = 0.35
    options.silenceMs = 1000
    options.minSpeechMs = 200
    return options
  }()
}

public enum SilenceEvent: Equatable, Sendable { case silence, nothing }

public struct SilenceDetector: Sendable {
  private struct State: Sendable {
    var began: Double?
    var speechSince: Double?
    var quietSince: Double?
    var heard = false
  }

  private var state = State()
  private let options: SilenceOptions

  public init(_ options: SilenceOptions = SilenceOptions()) { self.options = options }

  public var heard: Bool { state.heard }

  public mutating func reset() { state = State() }

  public mutating func push(_ level: Double, at now: Double) -> SilenceEvent? {
    let began = state.began ?? now
    if level >= options.speechLevel {
      let speechSince = state.speechSince ?? now
      state = State(began: began, speechSince: speechSince, quietSince: nil, heard: state.heard || now - speechSince >= options.minSpeechMs)
      return nil
    }
    let speechSince = state.heard ? state.speechSince : nil
    var quietSince = state.quietSince
    if level < options.quietLevel && state.heard {
      let since = quietSince ?? now
      quietSince = since
      if now - since >= options.silenceMs {
        state = State(began: began, speechSince: speechSince, quietSince: since, heard: true)
        return .silence
      }
    }
    state = State(began: began, speechSince: speechSince, quietSince: quietSince, heard: state.heard)
    return !state.heard && now - began >= options.noSpeechMs ? .nothing : nil
  }
}

public struct BargeIn: Sendable {
  static let level = 0.6
  static let neededMs = 400.0
  static let longestStepMs = 100.0
  static let falseAllowed = 2

  private var speechMs = 0.0
  private var lastAt: Double?
  private var pending = false
  private var falseCount = 0

  public init() {}

  public var allowed: Bool { falseCount < Self.falseAllowed }

  public mutating func restart() {
    falseCount = 0
    pending = false
    reset()
  }

  public mutating func reset() {
    speechMs = 0
    lastAt = nil
  }

  public mutating func heard(_ level: Double, at now: Double) -> Bool {
    let step = min(now - (lastAt ?? now), Self.longestStepMs)
    lastAt = now
    speechMs = max(0, speechMs + (level >= Self.level ? step : -step / 2))
    return speechMs >= Self.neededMs
  }

  public mutating func began() { pending = true }

  @discardableResult public mutating func settled(_ words: Bool) -> Bool {
    guard pending else { return false }
    pending = false
    if words { return false }
    falseCount += 1
    return true
  }
}

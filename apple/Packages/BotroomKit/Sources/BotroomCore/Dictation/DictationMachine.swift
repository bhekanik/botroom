import Foundation

public struct DictationMachine: Equatable, Sendable {
  public static let minimumMilliseconds = 600.0

  public enum Phase: String, CaseIterable, Equatable, Sendable { case idle, starting, asking, recording, keeping, transcribing }

  public enum Event: Equatable, Sendable {
    case tap(botId: String)
    case retry(botId: String)
    case cancel
    case interrupted
    case continued
    case limit(run: Int)
    case broken(run: Int)
    case ready(run: Int)
    case ask(run: Int)
    case blocked(run: Int)
    case started(run: Int)
    case startFailed(run: Int)
    case clip(run: Int, milliseconds: Double)
    case clipFailed(run: Int)
    case transcribed(run: Int, empty: Bool)
    case transcriptionFailed(run: Int, keep: Bool)
  }

  public enum Effect: Equatable, Sendable {
    case begin, loadSettings, startRecorder, stopRecorder, cancelRecorder
    case problem, tooShort, transcribe, abortTranscription
    case insert, noSpeech, showError, keep, keepUnsent
  }

  public enum Outcome: Equatable, Sendable {
    case applied([Effect])
    case ignored(Reason)
    public enum Reason: Equatable, Sendable { case busy, inactive, stale }
  }

  public private(set) var phase: Phase = .idle
  public private(set) var run = 0
  public private(set) var botId: String?

  public init() {}

  public mutating func apply(_ event: Event) -> Outcome {
    switch event {
    case .tap(let bot):
      switch phase {
      case .idle: return claim(bot, to: .starting, [.begin, .loadSettings])
      case .recording: return move(.transcribing, [.stopRecorder])
      default: return .ignored(.busy)
      }
    case .retry(let bot):
      return phase == .idle ? claim(bot, to: .transcribing, [.begin, .transcribe]) : .ignored(.busy)
    case .cancel:
      run += 1
      return move(.idle, [.abortTranscription, .cancelRecorder])
    case .interrupted:
      switch phase {
      case .starting, .asking:
        run += 1
        return move(.idle, [.cancelRecorder])
      case .recording: return move(.keeping, [.stopRecorder])
      default: return .ignored(.inactive)
      }
    case .continued:
      return phase == .asking ? move(.starting, [.startRecorder]) : .ignored(.inactive)
    case .limit(let observed):
      return during([.recording], observed) { $0.move(.transcribing, [.stopRecorder]) }
    case .broken(let observed):
      return during([.recording], observed) { $0.move(.idle, [.cancelRecorder, .showError]) }
    case .ready(let observed):
      return during([.starting], observed) { $0.move(.starting, [.startRecorder]) }
    case .ask(let observed):
      return during([.starting], observed) { $0.move(.asking, []) }
    case .blocked(let observed):
      return during([.starting], observed) { $0.move(.idle, [.problem]) }
    case .started(let observed):
      return during([.starting], observed) { $0.move(.recording, []) }
    case .startFailed(let observed):
      return during([.starting], observed) { $0.move(.idle, [.showError]) }
    case .clip(let observed, let milliseconds):
      return during([.transcribing, .keeping], observed) {
        if milliseconds < Self.minimumMilliseconds { return $0.move(.idle, [.tooShort]) }
        return $0.phase == .keeping ? $0.move(.idle, [.keepUnsent]) : $0.move(.transcribing, [.transcribe])
      }
    case .clipFailed(let observed):
      return during([.transcribing, .keeping], observed) { $0.move(.idle, [.showError]) }
    case .transcribed(let observed, let empty):
      return during([.transcribing], observed) { $0.move(.idle, [empty ? .noSpeech : .insert]) }
    case .transcriptionFailed(let observed, let keep):
      return during([.transcribing], observed) { $0.move(.idle, keep ? [.keep, .showError] : [.showError]) }
    }
  }

  private mutating func claim(_ bot: String, to phase: Phase, _ effects: [Effect]) -> Outcome {
    run += 1
    botId = bot
    return move(phase, effects)
  }

  private mutating func move(_ next: Phase, _ effects: [Effect]) -> Outcome {
    phase = next
    return .applied(effects)
  }

  private mutating func during(_ phases: Set<Phase>, _ observed: Int, _ change: (inout Self) -> Outcome) -> Outcome {
    guard observed == run else { return .ignored(.stale) }
    guard phases.contains(phase) else { return .ignored(.inactive) }
    return change(&self)
  }
}

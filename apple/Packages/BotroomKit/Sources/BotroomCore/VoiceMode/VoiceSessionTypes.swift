import Foundation

public enum VoicePhase: String, CaseIterable, Sendable { case idle, listening, transcribing, sending, thinking, speaking, paused }
public enum VoicePauseReason: String, Sendable { case hidden, typing, manual }
public enum VoiceMic: String, Sendable { case closed, opening, live }
public enum VoiceStopReason: String, Sendable { case stopped, silenceTimeout = "silence-timeout", error, sendFailed = "send-failed" }
public enum VoiceDetector: String, Sendable { case level, speech }

public struct VoiceSessionState: Equatable, Sendable {
  public struct Stopped: Equatable, Sendable {
    public let reason: VoiceStopReason
    public let message: String?
  }

  public var phase = VoicePhase.idle
  public var mic = VoiceMic.closed
  public var heard = false
  public var paused: VoicePauseReason?
  public var turns = 0
  public var interruptible = false
  public var stopped: Stopped?

  public init(
    phase: VoicePhase = .idle,
    mic: VoiceMic = .closed,
    heard: Bool = false,
    paused: VoicePauseReason? = nil,
    turns: Int = 0,
    interruptible: Bool = false,
    stopped: Stopped? = nil
  ) {
    self.phase = phase
    self.mic = mic
    self.heard = heard
    self.paused = paused
    self.turns = turns
    self.interruptible = interruptible
    self.stopped = stopped
  }

  public static let idle = VoiceSessionState()

  static let micPhases: Set<VoicePhase> = [.listening, .thinking, .speaking]

  public var problem: String? {
    if mic != .closed && !Self.micPhases.contains(phase) { return "the microphone is \(mic.rawValue) while \(phase.rawValue)" }
    if (paused != nil) != (phase == .paused) { return "a pause reason of \(paused?.rawValue ?? "null") while \(phase.rawValue)" }
    if stopped != nil && phase != .idle { return "a stop reason while \(phase.rawValue)" }
    return nil
  }
}

@MainActor
public protocol VoiceSessionEffects: AnyObject {
  func startRecording()
  func finishRecording()
  func cancelRecording()
  func send(_ text: String)
  func speak(_ text: String)
  func pauseSpeech()
  func resumeSpeech()
  func stopSpeech()
}

public struct VoiceSessionOptions: Sendable {
  public var silence = SilenceOptions()
  public var replyGraceMs = 2000.0
  public var noRunMs = 20_000.0
  public init() {}
}

public enum VoiceSessionEvent: String, CaseIterable, Sendable {
  case start, listen, hear, interrupt, finishUtterance, send, sent, back, speak, wait, block, resumeSpeech, stop

  public var transitions: [VoicePhase: Set<VoicePhase>] {
    switch self {
    case .start: [.idle: [.listening]]
    case .listen: [.listening: [.listening, .paused], .transcribing: [.listening, .paused], .thinking: [.listening, .paused], .paused: [.listening, .paused]]
    case .hear: [.thinking: [.listening]]
    case .interrupt: [.speaking: [.listening]]
    case .finishUtterance: [.listening: [.transcribing]]
    case .send: [.transcribing: [.sending]]
    case .sent: [.sending: [.thinking]]
    case .back: [.transcribing: [.thinking], .listening: [.thinking], .paused: [.thinking]]
    case .speak: [.thinking: [.speaking]]
    case .wait: [.speaking: [.thinking]]
    case .block: [.listening: [.paused], .speaking: [.paused]]
    case .resumeSpeech: [.paused: [.speaking]]
    case .stop: [.listening: [.idle], .transcribing: [.idle], .sending: [.idle], .thinking: [.idle], .speaking: [.idle], .paused: [.idle]]
    }
  }
}

public enum VoiceModeCopy {
  public static let silenceTimeout = String(localized: "Voice mode stopped: nothing heard for 30 seconds.")
  public static let sendFailed = String(localized: "Couldn’t send that. Your words are in the message box.")
  public static let speechLimit = String(localized: "Your monthly speech limit is reached, so Botroom can’t transcribe. Raise it in Settings → Usage & limits.")
  public static let speechWarning = String(localized: "You’ve used over 80% of your monthly speech limit.")
  public static let interrupted = String(localized: "Voice mode stopped because a call or another app took the microphone.")
  public static let notReady = String(localized: "Not ready yet. Try again in a moment.")
  public static let notStarted = String(localized: "The microphone didn’t start. Try again.")
  public static let start = String(localized: "Talk hands-free")
  public static let stop = String(localized: "Stop voice mode")
  public static let startLabel = String(localized: "Start voice mode")
  public static let finishDictating = String(localized: "Finish dictating first")
}

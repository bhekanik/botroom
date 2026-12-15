import Foundation

@MainActor
public final class VoiceSession {
  public private(set) var state = VoiceSessionState.idle {
    didSet { if state != oldValue { onChange?(state) } }
  }
  public var onChange: ((VoiceSessionState) -> Void)?

  private unowned let effects: any VoiceSessionEffects
  private let silence: SilenceOptions
  private let replyGraceMs: Double
  private let noRunMs: Double
  private var detector: SilenceDetector
  private var detectorKind = VoiceDetector.level
  private var busy = false
  private var hidden = false
  private var typing = false
  private var manualPaused = false
  private var resumeTo: VoicePhase?
  private var turnOpen = false
  private var sawBusy = false
  private var runDone = false
  private var thinkingSince = 0.0
  private var graceUntil: Double?
  private var toSay: [String] = []
  private var muted = false
  private var spoke = false
  private var barge = BargeIn()
  private var saying = ""
  private var cutOff: [String] = []

  public init(effects: any VoiceSessionEffects, options: VoiceSessionOptions = VoiceSessionOptions()) {
    self.effects = effects
    silence = options.silence
    replyGraceMs = options.replyGraceMs
    noRunMs = options.noRunMs
    detector = SilenceDetector(options.silence)
  }

  public var active: Bool { state.phase != .idle }
  public var awaitingReply: Bool { turnOpen }
  public var detecting: VoiceDetector { detectorKind }

  private var blocked: Bool { hidden || typing || manualPaused }
  private var pauseReason: VoicePauseReason { hidden ? .hidden : typing ? .typing : .manual }
  private var canInterrupt: Bool { detectorKind == .speech && barge.allowed }

  private func set(_ change: (inout VoiceSessionState) -> Void) {
    var next = state
    change(&next)
    state = next
  }

  @discardableResult private func move(_ event: VoiceSessionEvent, to phase: VoicePhase, _ change: (inout VoiceSessionState) -> Void = { _ in }) -> Bool {
    guard event.transitions[state.phase]?.contains(phase) == true else { return false }
    set {
      $0.phase = phase
      change(&$0)
    }
    return true
  }

  private func applyDetector(_ kind: VoiceDetector) {
    guard kind != detectorKind else { return }
    detectorKind = kind
    var options = silence
    if kind == .speech {
      let speech = SilenceOptions.speech
      options.speechLevel = speech.speechLevel
      options.quietLevel = speech.quietLevel
      options.silenceMs = speech.silenceMs
      options.minSpeechMs = speech.minSpeechMs
    }
    detector = SilenceDetector(options)
    set { $0.interruptible = canInterrupt }
  }

  public func start() {
    guard !active else { return }
    manualPaused = false
    forgetTurn()
    turnOpen = false
    sawBusy = false
    barge.restart()
    let interruptible = canInterrupt
    if move(.start, to: .listening, {
      $0 = .idle
      $0.phase = .listening
      $0.interruptible = interruptible
    }) { enterListening() }
  }

  public func stop(_ reason: VoiceStopReason = .stopped, message: String? = nil) {
    guard active else { return }
    let wasSpeaking = state.phase == .speaking || (state.phase == .paused && resumeTo == .speaking)
    resumeTo = nil
    manualPaused = false
    turnOpen = false
    forgetTurn()
    let turns = state.turns, interruptible = state.interruptible
    move(.stop, to: .idle) {
      $0 = .idle
      $0.turns = turns
      $0.interruptible = interruptible
      $0.stopped = .init(reason: reason, message: message)
    }
    effects.cancelRecording()
    if wasSpeaking { effects.stopSpeech() }
  }

  public func skip() {
    guard state.phase == .speaking else { return }
    effects.stopSpeech()
    toSay = []
    muted = true
    closeMic()
    if move(.wait, to: .thinking) { listenWhileWorking() }
  }

  private func forgetTurn() {
    toSay = []
    muted = false
    spoke = false
    runDone = false
    graceUntil = nil
    barge.reset()
    saying = ""
    cutOff = []
  }

  private func openMic() {
    detector.reset()
    barge.reset()
    set { $0.mic = .opening; $0.heard = false }
    effects.startRecording()
  }

  private func closeMic() {
    guard state.mic != .closed else { return }
    effects.cancelRecording()
    set { $0.mic = .closed; $0.heard = false }
  }

  private func enterListening() {
    closeMic()
    detector.reset()
    if blocked {
      resumeTo = .listening
      let reason = pauseReason
      move(.listen, to: .paused) { $0.paused = reason; $0.mic = .closed; $0.heard = false }
      return
    }
    if move(.listen, to: .listening, { $0.paused = nil; $0.mic = .closed; $0.heard = false }) { openMic() }
  }

  private func listenWhileWorking() {
    guard state.phase == .thinking else { return }
    if !toSay.isEmpty && !typing && !manualPaused {
      speakNext(.speak)
      return
    }
    if blocked { closeMic() } else if state.mic == .closed { openMic() }
  }

  private func backToWork() {
    closeMic()
    resumeTo = nil
    if move(.back, to: .thinking, { $0.paused = nil; $0.heard = false }) { listenWhileWorking() }
  }

  private func afterUtterance() {
    if turnOpen { backToWork() } else { enterListening() }
  }

  public func micOpened(_ kind: VoiceDetector) {
    guard state.mic == .opening, VoiceSessionState.micPhases.contains(state.phase) else { return }
    applyDetector(kind)
    if state.phase == .speaking && !state.interruptible { closeMic() } else { set { $0.mic = .live } }
  }

  public func failed(_ message: String) { stop(.error, message: message) }

  public func level(_ level: Double, at now: Double) {
    guard state.mic == .live else { return }
    let phase = state.phase
    if phase == .speaking {
      guard state.interruptible else { return }
      if barge.heard(level, at: now) { interrupt() }
      return
    }
    let event = detector.push(level, at: now)
    if phase == .thinking {
      if detector.heard && move(.hear, to: .listening, { $0.heard = true }) { barge.settled(true) }
      return
    }
    guard phase == .listening else { return }
    if detector.heard != state.heard { set { $0.heard = detector.heard } }
    switch event {
    case .silence: finishUtterance()
    case .nothing:
      if turnOpen {
        countFalseBarge()
        backToWork()
      } else {
        stop(.silenceTimeout, message: VoiceModeCopy.silenceTimeout)
      }
    case nil: break
    }
  }

  private func interrupt() {
    effects.stopSpeech()
    cutOff = ([saying] + toSay).filter { !$0.isEmpty }
    toSay = []
    muted = true
    closeMic()
    barge.began()
    if move(.interrupt, to: .listening, { $0.heard = false }) { openMic() }
  }

  private func countFalseBarge() {
    guard barge.settled(false) else { return }
    toSay = cutOff + toSay
    cutOff = []
    muted = false
    if !canInterrupt { set { $0.interruptible = false } }
  }

  public func sendNow() {
    if state.phase == .listening && state.mic == .live && detector.heard { finishUtterance() }
  }

  public func utteranceLimit() {
    guard state.mic == .live else { return }
    if state.phase == .listening && detector.heard {
      finishUtterance()
      return
    }
    if state.phase == .listening && turnOpen {
      backToWork()
      return
    }
    closeMic()
    openMic()
  }

  private func finishUtterance() {
    if move(.finishUtterance, to: .transcribing, { $0.mic = .closed }) { effects.finishRecording() }
  }

  public func transcribed(_ text: String?) {
    guard state.phase == .transcribing else { return }
    let words = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if words.isEmpty {
      countFalseBarge()
      afterUtterance()
      return
    }
    barge.settled(true)
    cutOff = []
    if move(.send, to: .sending) { effects.send(words) }
  }

  public func sent(_ ok: Bool, at now: Double) {
    guard state.phase == .sending else { return }
    guard ok else {
      stop(.sendFailed, message: VoiceModeCopy.sendFailed)
      return
    }
    thinkingSince = now
    sawBusy = busy
    forgetTurn()
    turnOpen = true
    if move(.sent, to: .thinking) { listenWhileWorking() }
  }

  public func setBusy(_ busy: Bool, at now: Double) {
    let was = self.busy
    self.busy = busy
    guard was != busy, turnOpen else { return }
    if busy {
      sawBusy = true
      runDone = false
      graceUntil = nil
    } else if sawBusy {
      runDone = true
      graceUntil = now + replyGraceMs
    }
  }

  public func say(_ text: String) {
    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !words.isEmpty, !muted, turnOpen else { return }
    spoke = true
    toSay.append(words)
    if state.phase == .thinking && !typing && !manualPaused { speakNext(.speak) }
  }

  private func speakNext(_ event: VoiceSessionEvent?) {
    let text = toSay.joined(separator: " ")
    toSay = []
    saying = text
    if let event {
      closeMic()
      guard move(event, to: .speaking) else { return }
    }
    effects.speak(text)
    if event != nil && state.interruptible && state.phase == .speaking && !blocked { openMic() }
  }

  public func speechEnded() {
    guard state.phase == .speaking else { return }
    if !toSay.isEmpty {
      speakNext(nil)
      return
    }
    closeMic()
    if move(.wait, to: .thinking) { listenWhileWorking() }
  }

  private func finishTurn() {
    turnOpen = false
    set { $0.turns += 1 }
    enterListening()
  }

  public func tick(_ now: Double) {
    guard state.phase == .thinking, toSay.isEmpty else { return }
    if !busy && !sawBusy && spoke && !runDone {
      runDone = true
      graceUntil = thinkingSince + replyGraceMs
    }
    if runDone, let graceUntil, now >= graceUntil {
      finishTurn()
      return
    }
    if !sawBusy && now - thinkingSince >= noRunMs { finishTurn() }
  }

  public func setHidden(_ hidden: Bool) {
    self.hidden = hidden
    reconcileBlock()
  }

  public func setTyping(_ typing: Bool) {
    self.typing = typing
    reconcileBlock()
  }

  public func pauseManual() {
    guard active, !manualPaused else { return }
    manualPaused = true
    reconcileBlock()
  }

  public func resumeManual() {
    guard active, manualPaused else { return }
    manualPaused = false
    reconcileBlock()
  }

  private func reconcileBlock() {
    let phase = state.phase
    if blocked {
      let reason = pauseReason
      switch phase {
      case .listening:
        closeMic()
        resumeTo = .listening
        move(.block, to: .paused) { $0.paused = reason; $0.heard = false }
      case .speaking:
        if typing || manualPaused {
          effects.pauseSpeech()
          closeMic()
          resumeTo = .speaking
          move(.block, to: .paused) { $0.paused = reason }
        } else {
          closeMic()
        }
      case .thinking: closeMic()
      case .paused: set { $0.paused = reason }
      default: break
      }
      return
    }
    if phase == .thinking {
      listenWhileWorking()
      return
    }
    if phase == .speaking {
      if state.interruptible && state.mic == .closed { openMic() }
      return
    }
    guard phase == .paused else { return }
    let target = resumeTo
    resumeTo = nil
    if target == .speaking {
      effects.resumeSpeech()
      if move(.resumeSpeech, to: .speaking, { $0.paused = nil }) && state.interruptible { openMic() }
    } else if turnOpen {
      backToWork()
    } else {
      enterListening()
    }
  }
}

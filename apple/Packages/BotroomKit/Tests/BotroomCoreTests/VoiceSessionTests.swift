import Foundation
import Testing
@testable import BotroomCore

@MainActor private final class Log: VoiceSessionEffects {
  var entries: [String] = []
  func startRecording() { entries.append("record") }
  func finishRecording() { entries.append("finish") }
  func cancelRecording() { entries.append("cancel") }
  func send(_ text: String) { entries.append("send:\(text)") }
  func speak(_ text: String) { entries.append("speak:\(text)") }
  func pauseSpeech() { entries.append("pause-speech") }
  func resumeSpeech() { entries.append("resume-speech") }
  func stopSpeech() { entries.append("stop-speech") }

  var recording: Bool {
    entries.reduce(false) { open, entry in entry == "record" ? true : entry == "finish" || entry == "cancel" ? false : open }
  }
  func count(_ entry: String) -> Int { entries.filter { $0 == entry }.count }
  var sends: [String] { entries.filter { $0.hasPrefix("send:") } }
}

@MainActor private final class Rig {
  let log = Log()
  let session: VoiceSession
  var now = 0.0

  init(_ options: VoiceSessionOptions = VoiceSessionOptions()) { session = VoiceSession(effects: log, options: options) }

  var state: VoiceSessionState { session.state }

  func say(_ ms: Double = 800) {
    session.micOpened(.level)
    var t = 0.0
    while t < ms { now += 16; session.level(0.9, at: now); t += 16 }
    t = 0
    while t < 1500 { now += 16; session.level(0, at: now); t += 16 }
  }
}

@MainActor @Suite struct VoiceSessionTests {
  @Test func wordsSaidDuringARunGoAtOnceAsASteerAndItGoesBackToWork() {
    let r = Rig()
    r.session.start()
    r.say()
    r.session.transcribed("Plan my week")
    r.session.sent(true, at: r.now)
    r.session.setBusy(true, at: r.now)
    #expect(r.state.phase == .thinking && r.state.mic == .opening)
    r.say()
    #expect(r.state.phase == .transcribing)
    r.session.transcribed("And keep Friday free")
    #expect(r.log.sends == ["send:Plan my week", "send:And keep Friday free"])
    r.session.sent(true, at: r.now)
    #expect(r.state.phase == .thinking)
  }

  @Test func itNeverListensOverItsOwnVoiceWithOnlyALoudnessMeter() {
    let r = Rig()
    r.session.start()
    r.say()
    r.session.transcribed("Tell me a story")
    r.session.sent(true, at: r.now)
    #expect(r.log.recording)
    r.session.say("Once upon a time.")
    #expect(r.state.phase == .speaking && r.state.mic == .closed && !r.state.interruptible)
    #expect(!r.log.recording)
    r.session.micOpened(.level)
    for i in 1...100 { r.session.level(0.9, at: r.now + Double(i) * 16) }
    #expect(!r.log.recording)
    #expect(r.state.phase == .speaking)
    #expect(r.log.sends == ["send:Tell me a story"])
    #expect(r.log.count("stop-speech") == 0)
  }

  @Test func itClosesTheMicrophoneWhileItSpeaksWhenTheSpeechDetectorStopsHearingInTime() {
    let r = Rig()
    r.session.start()
    r.session.micOpened(.speech)
    for t in stride(from: 32.0, through: 800, by: 32) { r.session.level(0.9, at: t) }
    for t in stride(from: 832.0, through: 2000, by: 32) { r.session.level(0, at: t) }
    r.session.transcribed("Tell me a story")
    r.session.sent(true, at: 2000)
    r.session.say("Once upon a time.")
    #expect(r.state.phase == .speaking && r.state.mic == .opening && r.state.interruptible)
    r.session.micOpened(.level)
    #expect(r.state.phase == .speaking && r.state.mic == .closed && !r.state.interruptible)
    #expect(!r.log.recording)
  }

  @Test func speechWhileItSpeaksStopsTheVoiceAndListens() {
    let r = Rig()
    r.session.start()
    r.session.micOpened(.speech)
    for t in stride(from: 32.0, through: 800, by: 32) { r.session.level(0.9, at: t) }
    for t in stride(from: 832.0, through: 2000, by: 32) { r.session.level(0, at: t) }
    r.session.transcribed("Tell me a story")
    r.session.sent(true, at: 2000)
    r.session.say("Once upon a time.")
    r.session.micOpened(.speech)
    var at = 2000.0
    while r.state.phase == .speaking && at < 3000 { at += 32; r.session.level(0.9, at: at) }
    #expect(r.state.phase == .listening && r.log.count("stop-speech") == 1)
    #expect(at - 2000 >= BargeIn.neededMs && at - 2000 <= BargeIn.neededMs + 64, "interrupted after \(at - 2000) ms")
  }

  @Test(arguments: [VoicePhase.transcribing, .speaking])
  func escAndStopEndEverythingAtOnce(_ phase: VoicePhase) {
    let r = Rig()
    r.session.start()
    r.say()
    if phase == .speaking {
      r.session.transcribed("Words")
      r.session.sent(true, at: r.now)
      r.session.say("Reply")
    }
    #expect(r.state.phase == phase)
    r.session.stop()
    #expect(r.state.phase == .idle && r.state.mic == .closed && r.state.stopped?.reason == .stopped)
    #expect(r.log.count("cancel") >= 1)
    #expect(r.log.count("stop-speech") == (phase == .speaking ? 1 : 0))
    let before = r.log.entries.count
    r.session.transcribed("late")
    r.session.say("late")
    r.session.sent(true, at: 0)
    r.session.speechEnded()
    r.session.setBusy(false, at: 0)
    r.session.level(0.5, at: 0)
    r.session.tick(1e9)
    #expect(r.log.entries.count == before)
    #expect(r.state.phase == .idle)
  }

  @Test func aHiddenAppClosesTheMicrophoneAndListensAgainWhenItIsBack() {
    let r = Rig()
    r.session.start()
    r.session.micOpened(.level)
    r.session.setHidden(true)
    #expect(r.state.phase == .paused && r.state.paused == .hidden && r.state.mic == .closed)
    #expect(r.log.count("cancel") == 1)
    r.session.level(0.5, at: 0)
    #expect(!r.state.heard)
    r.session.setHidden(false)
    #expect(r.state.phase == .listening && r.state.mic == .opening && r.state.paused == nil)
    #expect(r.log.count("record") == 2)
  }

  @Test func lockingOrHidingWhileSpeakingClosesTheMicAndKeepsPlaying() {
    let r = Rig()
    r.session.start()
    r.session.micOpened(.speech)
    var t = 0.0
    while t < 300 { r.session.level(0.8, at: t); t += 16 }
    while t <= 1400 { r.session.level(0, at: t); t += 16 }
    r.session.transcribed("Read the summary")
    r.session.sent(true, at: 1500)
    r.session.setBusy(true, at: 1600)
    r.session.say("Here is the summary.")
    r.session.micOpened(.speech)
    #expect(r.state.phase == .speaking && r.state.mic == .live)
    r.session.setHidden(true)
    #expect(r.state.phase == .speaking && r.state.mic == .closed)
    #expect(r.log.count("pause-speech") == 0)
    r.session.setHidden(false)
    #expect(r.state.phase == .speaking && r.state.mic == .opening)
  }

  @Test func manualPausePausesSpeechAndResumesOnDemand() {
    let r = Rig()
    r.session.start()
    r.say()
    r.session.transcribed("Read the report")
    r.session.sent(true, at: r.now)
    r.session.say("First sentence. Second sentence.")
    #expect(r.state.phase == .speaking)
    r.session.pauseManual()
    #expect(r.state.phase == .paused && r.state.paused == .manual)
    #expect(r.log.count("pause-speech") == 1)
    r.session.resumeManual()
    #expect(r.state.phase == .speaking && r.state.paused == nil)
    #expect(r.log.count("resume-speech") == 1)
  }

  @Test func thirtySecondsOfNothingEndsTheMode() {
    let r = Rig()
    r.session.start()
    r.session.micOpened(.level)
    var at = 0.0
    while r.state.phase != .idle && at < 31_000 { at += 16; r.session.level(0.01, at: at) }
    #expect(r.state.stopped == .init(reason: .silenceTimeout, message: "Voice mode stopped: nothing heard for 30 seconds."))
    #expect(at >= 30_000 && at < 30_100)
  }

  @Test func theEndOfATurnFollowsTheWebsThresholds() {
    struct Row { let detector: VoiceDetector; let speech: Double; let quiet: Double; let speechMs: Double; let sendsAfterMs: Double? }
    let rows = [
      Row(detector: .level, speech: 0.12, quiet: 0.069, speechMs: 260, sendsAfterMs: 1400),
      Row(detector: .level, speech: 0.119, quiet: 0, speechMs: 2000, sendsAfterMs: nil),
      Row(detector: .level, speech: 0.5, quiet: 0.07, speechMs: 2000, sendsAfterMs: nil),
      Row(detector: .level, speech: 0.5, quiet: 0, speechMs: 240, sendsAfterMs: nil),
      Row(detector: .speech, speech: 0.6, quiet: 0.34, speechMs: 210, sendsAfterMs: 1000),
      Row(detector: .speech, speech: 0.59, quiet: 0, speechMs: 2000, sendsAfterMs: nil),
      Row(detector: .speech, speech: 0.9, quiet: 0.35, speechMs: 2000, sendsAfterMs: nil),
    ]
    for row in rows {
      let r = Rig()
      r.session.start()
      r.session.micOpened(row.detector)
      var at = 0.0
      while at < row.speechMs { at += 16; r.session.level(row.speech, at: at) }
      let quietFrom = at
      while r.state.phase == .listening && at < quietFrom + 5000 { at += 16; r.session.level(row.quiet, at: at) }
      if let expected = row.sendsAfterMs {
        #expect(r.state.phase == .transcribing, "\(row.detector) \(row.speech)/\(row.quiet)")
        #expect(at - quietFrom >= expected && at - quietFrom <= expected + 32, "\(row.detector) sent after \(at - quietFrom) ms")
      } else {
        #expect(r.state.phase == .listening, "\(row.detector) \(row.speech)/\(row.quiet)")
      }
    }
  }

  @Test func theRecordingIsOneAtATimeAndHeldExactlyWhileTheMicrophoneShowsOpen() {
    let next: [VoicePhase: Set<VoicePhase>] = [
      .idle: [.listening], .listening: [.transcribing, .thinking, .paused, .idle],
      .transcribing: [.sending, .listening, .thinking, .paused, .idle], .sending: [.thinking, .idle],
      .thinking: [.listening, .speaking, .paused, .idle], .speaking: [.listening, .thinking, .paused, .idle],
      .paused: [.listening, .thinking, .speaking, .idle],
    ]
    var x: UInt64 = 7919
    func random(_ n: Int) -> Int {
      x = (x &* 1_664_525 &+ 1_013_904_223) % 4_294_967_296
      return Int(Double(x) / 4_294_967_296 * Double(n))
    }
    final class Counter: VoiceSessionEffects {
      var open = 0
      var twice = false
      func startRecording() { open += 1; if open != 1 { twice = true } }
      func finishRecording() { open = 0 }
      func cancelRecording() { open = 0 }
      func send(_ text: String) {}
      func speak(_ text: String) {}
      func pauseSpeech() {}
      func resumeSpeech() {}
      func stopSpeech() {}
    }
    let counter = Counter()
    var options = VoiceSessionOptions()
    options.replyGraceMs = 300
    options.noRunMs = 500
    let session = VoiceSession(effects: counter, options: options)
    var seen: Set<VoicePhase> = [.idle]
    var phase = session.state.phase
    var bad: [String] = []
    session.onChange = { state in
      if state.phase != phase {
        if next[phase]?.contains(state.phase) != true { bad.append("\(phase) to \(state.phase)") }
        seen.insert(state.phase)
        phase = state.phase
      }
    }
    var now = 0.0
    let calls: [() -> Void] = [
      { session.start() },
      { if random(25) == 0 { session.stop() } },
      { session.skip() },
      { session.micOpened(random(2) == 0 ? .speech : .level) },
      { if random(40) == 0 { session.failed("boom") } },
      {
        session.micOpened(random(2) == 0 ? .speech : .level)
        for _ in 0..<40 { now += 16; session.level(0.5, at: now) }
        for _ in 0..<100 { now += 16; session.level(0, at: now) }
      },
      { session.sendNow() },
      { if random(6) == 0 { session.utteranceLimit() } },
      { session.transcribed(random(3) != 0 ? "words" : nil) },
      { session.sent(random(5) > 0, at: now) },
      { session.setBusy(random(2) == 0, at: now) },
      { session.say("a reply") },
      { session.speechEnded() },
      { session.tick(now) },
      { session.setHidden(random(2) == 0) },
      { session.setTyping(random(2) == 0) },
    ]
    for step in 0..<4000 {
      now += Double(random(400))
      calls[random(calls.count)]()
      let state = session.state
      #expect((state.mic != .closed) == (counter.open == 1), "step \(step), \(state.phase)")
      if counter.open == 1 { #expect(VoiceSessionState.micPhases.contains(state.phase), "step \(step)") }
      if state.phase == .speaking && state.mic == .live { #expect(state.interruptible, "step \(step)") }
      #expect(state.problem == nil, "step \(step): \(state.problem ?? "")")
    }
    #expect(!counter.twice, "two recordings were open at once")
    #expect(bad.isEmpty, "\(bad.prefix(3))")
    #expect(seen == Set(VoicePhase.allCases))
  }
}

@Suite struct VoiceSilenceTests {
  private static let frame = 256, rate = 16_000.0

  private static func tone(_ amplitude: Double, _ offset: Int) -> [Float] {
    (0..<frame).map { Float(amplitude * sin(2 * .pi * 220 * Double($0 + offset) / rate)) }
  }

  private static func noise(_ amplitude: Double, _ seed: Int) -> [Float] {
    var x = UInt64(seed)
    return (0..<frame).map { _ in
      x = (x &* 1_664_525 &+ 1_013_904_223) % 4_294_967_296
      return Float(amplitude * (Double(x) / 4_294_967_296 * 2 - 1))
    }
  }

  private enum Sound { case room, tone(Double) }

  private static func run(_ script: [(Sound, Int)]) -> (fired: Int?, heard: Bool) {
    var detector = SilenceDetector()
    var now = 0, fired: Int?
    for (sound, ms) in script {
      var t = 0
      while t < ms {
        let samples: [Float] = switch sound {
        case .room: noise(0.03, now)
        case .tone(let amplitude): tone(amplitude, now)
        }
        if detector.push(DictationEncoder.level(samples), at: Double(now)) == .silence, fired == nil { fired = now }
        t += 16
        now += 16
      }
    }
    return (fired, detector.heard)
  }

  @Test func roomNoiseAndAClickShorterThanTheMinimumAreNotSpeech() {
    let spoken = Self.run([(.room, 600), (.tone(0.4), 1000), (.room, 3000)])
    #expect(spoken.heard && spoken.fired != nil)
    let room = Self.run([(.room, 5000)])
    #expect(!room.heard && room.fired == nil)
    let click = Self.run([(.tone(0), 300), (.tone(0.5), 100), (.tone(0), 4000)])
    #expect(!click.heard && click.fired == nil)
  }

  @Test func bargeInNeedsFourHundredMillisecondsAndForgivesShortGaps() {
    var barge = BargeIn()
    var at = 0.0
    var fired: Double?
    while fired == nil && at < 2000 {
      at += 32
      let level = Int(at / 32) % 5 == 0 ? 0.1 : 0.9
      if barge.heard(level, at: at) { fired = at }
    }
    #expect(fired != nil && fired! > 400 && fired! < 700)
    barge.restart()
    barge.began()
    #expect(barge.settled(false) && barge.allowed)
    barge.began()
    #expect(barge.settled(false) && !barge.allowed)
  }
}

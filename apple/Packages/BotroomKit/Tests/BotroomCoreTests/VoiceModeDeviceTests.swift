import AVFoundation
import Foundation
import Testing
@testable import BotroomCore

private final class FakeEngine: VoiceModeEngine, @unchecked Sendable {
  private let lock = NSLock()
  private var inside = false
  private var log: [String] = []
  private var overlap = false
  private var running = false
  private var playing = false
  private var input = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
  private var outRate: Double = 48_000
  private var tapped: AVAudioFormat?
  private var connectedRate: Double?
  private var lastRate: Float = 1.0
  private var badPlay = false
  private var pending: [@Sendable () -> Void] = []
  private var handler: (@Sendable (VoiceEngineEvent) -> Void)?
  var failVoiceProcessing = false
  var failStart = false

  var calls: [String] { lock.withLock { log } }
  var overlapped: Bool { lock.withLock { overlap } }
  var tapRate: Double? { lock.withLock { tapped?.sampleRate } }
  var currentConnectedRate: Double? { lock.withLock { connectedRate } }
  var currentRate: Float { lock.withLock { lastRate } }
  var playedWhileStopped: Bool { lock.withLock { badPlay } }
  var isRunning: Bool { lock.withLock { running } }
  var inputFormat: AVAudioFormat { lock.withLock { input } }
  var outputRate: Double { lock.withLock { outRate } }
  var playerPlaying: Bool { lock.withLock { playing } }

  private func enter(_ name: String, _ change: () -> Void = {}) {
    lock.withLock {
      if inside { overlap = true }
      inside = true
      log.append(name)
    }
    Thread.sleep(forTimeInterval: 0.0005)
    lock.withLock {
      change()
      inside = false
    }
  }

  func activate() throws(DictationRecorderFailure) { enter("activate") }
  func deactivate() { enter("deactivate") }

  func enableVoiceProcessing() throws(DictationRecorderFailure) {
    enter("voice processing")
    if failVoiceProcessing { throw .failed }
  }

  func connect(_ format: AVAudioFormat) { enter("connect") { connectedRate = format.sampleRate } }
  func disconnect() { enter("disconnect") }
  func installTap(_ format: AVAudioFormat, _ receive: @escaping @Sendable (AVAudioPCMBuffer) -> Void) { enter("tap \(Int(format.sampleRate))") { tapped = format } }
  func removeTap() { enter("untap") { tapped = nil } }

  func start() throws {
    enter("start")
    if failStart { throw CancellationError() }
    lock.withLock { running = true }
  }

  func pause() { enter("pause") { running = false; playing = false } }
  func stop() { enter("stop") { running = false; playing = false } }
  func schedule(_ buffer: AVAudioPCMBuffer, _ played: @escaping @Sendable () -> Void) { enter("schedule") { pending.append(played) } }
  func play() { enter("play") { if !running { badPlay = true }; playing = true } }
  func pausePlayer() { enter("pause player") { playing = false } }

  func stopPlayer() {
    var done: [@Sendable () -> Void] = []
    enter("stop player") { playing = false; done = pending; pending = [] }
    done.forEach { $0() }
  }

  func setRate(_ rate: Float) { lock.withLock { lastRate = rate } }
  func observe(_ handler: @escaping @Sendable (VoiceEngineEvent) -> Void) { lock.withLock { self.handler = handler } }
  func unobserve() { lock.withLock { handler = nil } }

  func playAll() {
    let done = lock.withLock { () -> [@Sendable () -> Void] in
      defer { pending = [] }
      return pending
    }
    done.forEach { $0() }
  }

  func playFirst() {
    let done = lock.withLock { () -> (@Sendable () -> Void)? in pending.isEmpty ? nil : pending.removeFirst() }
    done?()
  }

  var scheduledCount: Int { lock.withLock { pending.count } }

  func fire(_ event: VoiceEngineEvent) { lock.withLock { handler }?(event) }

  func routeMoves(to rate: Double?, output: Double? = nil) {
    lock.withLock {
      running = false
      playing = false
      if let output { outRate = output }
      input = rate.flatMap { AVAudioFormat(standardFormatWithSampleRate: $0, channels: 1) } ?? AVAudioFormat()
    }
    fire(.configurationChanged)
  }
}

private final class Box<Value>: @unchecked Sendable {
  private let lock = NSLock()
  private var stored: Value
  init(_ value: Value) { stored = value }
  var value: Value {
    get { lock.withLock { stored } }
    set { lock.withLock { stored = newValue } }
  }
}

@Suite(.serialized) struct VoiceModeDeviceTests {
  private func device(_ engine: FakeEngine) -> VoiceModeDevice {
    VoiceModeDevice(engine: engine, queue: DispatchQueue(label: "test.voice.device.\(UUID().uuidString)"))
  }

  private func sound(seconds: Double = 0.1) -> Box<AVAudioPCMBuffer> {
    let frames = AVAudioFrameCount(seconds * 48_000)
    let buffer = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!, frameCapacity: frames)!
    buffer.frameLength = frames
    for frame in 0..<Int(frames) { buffer.floatChannelData![0][frame] = Float(frame) }
    return Box(buffer)
  }

  private func open(_ device: VoiceModeDevice, ends: Box<[VoiceAudioEnd]> = Box([])) async throws {
    try await device.open(capture: { _ in }, ended: { end in ends.value.append(end) })
  }

  private func until(_ what: String, _ done: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(20)
    while !done() {
      guard ContinuousClock.now < deadline else { Issue.record("Timed out waiting for \(what)"); return }
      try await Task.sleep(for: .milliseconds(5))
    }
  }

  private func since(_ engine: FakeEngine, _ mark: Int) -> [String] { Array(engine.calls.dropFirst(mark)) }

  @Test func aStartThatFailsAfterTheSessionIsActiveDeactivatesIt() async {
    let engine = FakeEngine()
    engine.failVoiceProcessing = true
    let device = device(engine)
    await #expect(throws: DictationRecorderFailure.failed) { try await open(device) }
    #expect(engine.calls == ["activate", "voice processing", "stop", "deactivate"])
  }

  @Test func stopRightAfterStartWaitsForTheStartAndLeavesNothingOpen() async throws {
    for _ in 0..<20 {
      let engine = FakeEngine()
      let device = device(engine)
      let opening = Task.detached { try? await device.open(capture: { _ in }, ended: { _ in }) }
      while engine.calls.isEmpty { await Task.yield() }
      device.close()
      device.listen(true)
      device.stopPlayback()
      await opening.value
      await device.settled()
      #expect(!engine.overlapped)
      #expect(!engine.isRunning && engine.tapRate == nil)
      #expect(engine.calls.filter { $0 == "activate" }.count == engine.calls.filter { $0 == "deactivate" }.count)
      #expect(engine.calls.last == "deactivate")
    }
  }

  @Test func aSentenceNeverPlaysOnAnEngineThatDidNotStart() async throws {
    let engine = FakeEngine()
    engine.failStart = true
    let device = device(engine)
    let ends = Box<[VoiceAudioEnd]>([])
    try await open(device, ends: ends)
    let buffer = sound()
    let reading = Task.detached { try? await device.run { device, feed in device.add(buffer.value, to: feed); device.seal(feed) } }
    try await until("the sentence") { engine.calls.contains("schedule") }
    await device.settled()
    #expect(ends.value == [.notStarted], "an engine that never ran did not start; it did not stop")
    #expect(engine.calls.contains("schedule") && !engine.calls.contains("play") && !engine.playedWhileStopped)
    device.close()
    await reading.value
  }

  @Test func pausingHoldsTheVoiceStopsTheMicrophoneAndKeepsLaterSoundForResume() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    try await open(device)
    let feed = Box<VoiceModeDevice.Feed?>(nil)
    let first = sound(), second = sound()
    let reading = Task.detached { try await device.run { device, started in feed.value = started; device.add(first.value, to: started) } }
    try await until("the sentence") { engine.playerPlaying }
    #expect(engine.isRunning && engine.playerPlaying)
    device.pausePlayback()
    await device.settled()
    #expect(!engine.isRunning && !engine.playerPlaying, "a paused voice runs no engine, so the microphone is off")
    let mark = engine.calls.count
    device.add(second.value, to: try #require(feed.value))
    await device.settled()
    #expect(since(engine, mark) == ["schedule"], "the device voice keeps writing while paused, and none of it plays")
    #expect(!engine.isRunning && !engine.playerPlaying && !engine.playedWhileStopped)
    device.resumePlayback()
    await device.settled()
    #expect(engine.isRunning && engine.playerPlaying)
    device.seal(try #require(feed.value))
    engine.playAll()
    try await reading.value
    await device.settled()
    #expect(!engine.isRunning)
    device.close()
  }

  @Test func stopAfterAPauseLetsTheNextSentencePlay() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    try await open(device)
    let first = sound(), second = sound()
    let reading = Task.detached { try await device.run { device, feed in device.add(first.value, to: feed) } }
    try await until("the sentence") { engine.playerPlaying }
    device.pausePlayback()
    device.stopPlayback()
    try await reading.value
    let next = Task.detached { try await device.run { device, feed in device.add(second.value, to: feed); device.seal(feed) } }
    try await until("the next sentence") { engine.playerPlaying }
    #expect(engine.isRunning)
    engine.playAll()
    try await next.value
    device.close()
  }

  @Test func aRouteChangeRebuildsTheTapAndGoesOnFromTheHalfSecondThatWasPlaying() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    let ends = Box<[VoiceAudioEnd]>([])
    try await open(device, ends: ends)
    device.listen(true)
    let buffer = sound(seconds: 1.5)
    let finished = Box(false)
    let reading = Task.detached {
      try await device.run { device, feed in device.add(buffer.value, to: feed); device.seal(feed) }
      finished.value = true
    }
    try await until("the sentence") { engine.playerPlaying && engine.scheduledCount == 3 }
    #expect(engine.isRunning && engine.tapRate == 48_000)
    engine.playFirst()
    try await until("the first half second") { engine.scheduledCount == 2 }
    await device.settled()
    let mark = engine.calls.count
    engine.routeMoves(to: 16_000)
    await device.settled()
    #expect(since(engine, mark) == ["stop player", "untap", "tap 16000", "schedule", "schedule", "start", "play"],
            "only the two half seconds not yet played are scheduled again")
    #expect(engine.isRunning && engine.playerPlaying && engine.tapRate == 16_000)
    #expect(!finished.value, "the sentence is held, not dropped")
    engine.playAll()
    try await reading.value
    #expect(ends.value.isEmpty)
    device.close()
  }

  @Test func aLongSoundIsCutIntoHalfSecondsInOrder() throws {
    let buffer = sound(seconds: 1.2).value
    let slices = VoiceAudioDecoder.slices(buffer, seconds: 0.5)
    #expect(slices.map(\.frameLength) == [24_000, 24_000, 9_600])
    #expect(slices.map { $0.floatChannelData![0][0] } == [0, 24_000, 48_000])
    #expect(slices.last.map { $0.floatChannelData![0][Int($0.frameLength) - 1] } == 57_599)
  }

  @Test func decodesAudioDataAndResamplesToDeviceFormat() throws {
    let sourceFormat = try #require(AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 24_000, channels: 1, interleaved: true))
    let frameCount: AVAudioFrameCount = 4_800
    let pcm = try #require(AVAudioPCMBuffer(pcmFormat: sourceFormat, frameCapacity: frameCount))
    pcm.frameLength = frameCount
    let samples = try #require(pcm.int16ChannelData?[0])
    for i in 0..<Int(frameCount) {
      samples[i] = Int16(sin(Double(i) * 2 * .pi * 440 / 24_000) * 16_000)
    }
    let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent("voice-decode-\(UUID().uuidString).wav")
    defer { try? FileManager.default.removeItem(at: tempURL) }
    do {
      let writer = try AVAudioFile(forWriting: tempURL, settings: sourceFormat.settings, commonFormat: .pcmFormatInt16, interleaved: true)
      try writer.write(from: pcm)
    }
    let wavData = try Data(contentsOf: tempURL)
    let targetFormat = try #require(AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1))
    let decoded = try #require(VoiceAudioDecoder.decode(wavData, to: targetFormat))
    #expect(decoded.frameLength >= 9_000 && decoded.frameLength <= 10_200)
    let out = try #require(decoded.floatChannelData?[0])
    let peak = (0..<Int(decoded.frameLength)).reduce(Float(0)) { max($0, abs(out[$1])) }
    #expect(peak > 0.2)
  }

  @Test func aRouteChangeThatLeavesNoMicrophoneSaysSo() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    let ends = Box<[VoiceAudioEnd]>([])
    try await open(device, ends: ends)
    device.listen(true)
    await device.settled()
    engine.routeMoves(to: nil)
    await device.settled()
    #expect(ends.value == [.noMicrophone])
    device.close()
  }

  @Test func aRouteChangeThatKeepsTheFormatWhileRunningChangesNothing() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    try await open(device)
    device.listen(true)
    await device.settled()
    let mark = engine.calls.count
    engine.fire(.routeChanged)
    await device.settled()
    #expect(since(engine, mark).isEmpty)
    #expect(engine.isRunning && engine.tapRate == 48_000)
    device.close()
  }

  @Test func listeningOffPausesARunningEngine() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    try await open(device)
    device.listen(true)
    await device.settled()
    #expect(engine.isRunning)
    device.listen(false)
    await device.settled()
    #expect(!engine.isRunning && engine.calls.last == "pause")
    device.close()
  }

  @Test(arguments: [(VoiceEngineEvent.interrupted, VoiceAudioEnd.interrupted), (.reset, .failed)])
  func anInterruptionOrAResetEndsVoiceModeOnce(_ event: VoiceEngineEvent, _ end: VoiceAudioEnd) async throws {
    let engine = FakeEngine()
    let device = device(engine)
    let ends = Box<[VoiceAudioEnd]>([])
    try await open(device, ends: ends)
    device.listen(true)
    await device.settled()
    engine.fire(event)
    engine.fire(event)
    await device.settled()
    #expect(ends.value == [end])
    device.close()
  }

  @Test func closeWhileListeningStopsAndReleasesEverything() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    try await open(device)
    device.listen(true)
    await device.settled()
    let mark = engine.calls.count
    device.close()
    await device.settled()
    #expect(since(engine, mark) == ["stop player", "untap", "stop", "disconnect", "deactivate"])
    #expect(!engine.isRunning && engine.tapRate == nil)
    engine.fire(.interrupted)
    await device.settled()
    #expect(since(engine, mark).count == 5, "a closed device ignores later events")
  }

  @Test func aRouteChangeThatCannotRestartTheEngineEndsVoiceMode() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    let ends = Box<[VoiceAudioEnd]>([])
    try await open(device, ends: ends)
    device.listen(true)
    await device.settled()
    engine.failStart = true
    engine.routeMoves(to: 16_000)
    await device.settled()
    #expect(ends.value == [.failed])
    #expect(!engine.playedWhileStopped)
    device.close()
  }

  @Test func streamResamplerPreservesWaveformContinuityAcrossSmallAndOddChunks() throws {
    let sourceSamples = (0..<2_400).map { i in
      Float(sin(Double(i) * 2.0 * .pi * 440.0 / 24_000.0) * 0.6)
    }
    let pcm = PCMStreamResampler.encodePCM16(sourceSamples)

    let upsampler = PCMStreamResampler(inputRate: 24_000, outputRate: 48_000)
    var out48: [Float] = []
    var offset = 0
    var toggle = false
    while offset < pcm.count {
      let step = toggle ? 97 : 195
      toggle.toggle()
      let end = min(pcm.count, offset + step)
      out48.append(contentsOf: upsampler.appendPCM16(pcm.subdata(in: offset..<end)))
      offset = end
    }
    #expect(out48.count >= 4_750 && out48.count <= 4_820)
    var maxStep48: Float = 0
    for i in 1..<out48.count {
      maxStep48 = max(maxStep48, abs(out48[i] - out48[i - 1]))
    }
    #expect(maxStep48 < 0.08, "upsampled 440 Hz sine wave stays continuous across odd byte chunk boundaries")

    let downsampler = PCMStreamResampler(inputRate: 48_000, outputRate: 16_000)
    var out16: [Float] = []
    var pos = 0
    while pos < out48.count {
      let end = min(out48.count, pos + 512)
      out16.append(contentsOf: downsampler.process(Array(out48[pos..<end])))
      pos = end
    }
    #expect(out16.count >= 1_550 && out16.count <= 1_620)
    var maxStep16: Float = 0
    for i in 1..<out16.count {
      maxStep16 = max(maxStep16, abs(out16[i] - out16[i - 1]))
    }
    #expect(maxStep16 < 0.2, "downsampled 440 Hz sine wave stays continuous across chunk boundaries")
  }

  @Test func livePCMPlaybackPreRollsBeforePlayingAndFlushesOnFinish() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    try await open(device)
    #expect(engine.currentRate == 1.0)

    let twentyMs = PCMStreamResampler.encodePCM16([Float](repeating: 0.25, count: 480))
    device.enqueuePCM16(twentyMs, sampleRate: 24_000)
    await device.settled()
    #expect(!engine.playerPlaying && engine.scheduledCount == 0, "first 20 ms chunk waits in the jitter buffer")

    device.finishStreamPlayback()
    await device.settled()
    #expect(engine.playerPlaying && engine.scheduledCount >= 1, "audio.done flushes short replies immediately")

    device.clearStreamPlayback()
    await device.settled()
    #expect(!engine.playerPlaying && engine.scheduledCount == 0)

    for _ in 0..<7 {
      device.enqueuePCM16(twentyMs, sampleRate: 24_000)
    }
    await device.settled()
    #expect(engine.playerPlaying && engine.scheduledCount >= 3, "140 ms burst crosses pre-roll threshold and schedules coalesced chunks")
    device.close()
  }

  @Test func routeChangeWithNewOutputRateReconnectsPlayerFormat() async throws {
    let engine = FakeEngine()
    let device = device(engine)
    try await open(device)
    device.listen(true)
    await device.settled()
    #expect(engine.currentConnectedRate == 48_000)

    engine.routeMoves(to: 16_000, output: 16_000)
    await device.settled()
    #expect(engine.currentConnectedRate == 16_000)
    #expect(engine.tapRate == 16_000)
    device.close()
  }
}

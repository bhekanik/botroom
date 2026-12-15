import AVFoundation
import Foundation

final class VoiceModeDevice: VoiceModeAudio, @unchecked Sendable {
  static let shared = DispatchQueue(label: "botroom.voice.device")
  static let sliceSeconds = 0.5

  private let queue: DispatchQueue
  private let engine: any VoiceModeEngine
  private var synthesizer: AVSpeechSynthesizer?
  private let tap = Tap()
  private var format: AVAudioFormat?
  private var tapFormat: AVAudioFormat?
  private var activated = false
  private var connected = false
  private var opened = false
  private var listening = false
  private var paused = false
  private var ran = false
  private var generation = 0
  private var epoch = 0
  private var nextId = 0
  private var ended: (@Sendable (VoiceAudioEnd) -> Void)?
  private var waiting: [Int: CheckedContinuation<Bool, Never>] = [:]
  private var scheduled: [Scheduled] = []
  private var streamConverter: AVAudioConverter?
  private var streamSourceRate: Double = 0
  private var streamEpoch = 0

  var supportsRealtimeStreaming: Bool { true }

  init(engine: any VoiceModeEngine = VoiceModeHardware(), queue: DispatchQueue = VoiceModeDevice.shared) {
    self.engine = engine
    self.queue = queue
  }

  var permission: MicrophonePermission {
    switch AVAudioApplication.shared.recordPermission {
    case .granted: .granted
    case .denied: .denied
    default: .undetermined
    }
  }

  func requestPermission() async -> Bool { await AVAudioApplication.requestRecordPermission() }

  func open(capture: @escaping @Sendable (AVAudioPCMBuffer) -> Void, ended: @escaping @Sendable (VoiceAudioEnd) -> Void) async throws(DictationRecorderFailure) {
    let result = await withCheckedContinuation { (continuation: CheckedContinuation<Result<Void, DictationRecorderFailure>, Never>) in
      queue.async { continuation.resume(returning: self.begin(capture: capture, ended: ended)) }
    }
    try result.get()
  }

  func listen(_ on: Bool) {
    queue.async {
      guard self.opened else { return }
      self.listening = on
      self.tap.listen(on)
      self.refresh()
    }
  }

  func close() { queue.async { self.shut() } }

  func play(_ data: Data, rate: Double) async throws(ReadAloudFailure) {
    guard let format = await read({ self.opened ? self.format : nil }) else { return }
    guard let buffer = VoiceAudioDecoder.decode(data, to: format) else {
      throw .failed("That audio couldn’t be played.")
    }
    _ = VoiceAudioDecoder.ramp(buffer, from: 0)
    setRate(rate)
    let sound = Unchecked(buffer)
    try await run { device, feed in
      device.schedule(sound.value, for: feed)
      device.end(feed)
    }
  }

  func speak(_ text: String, voice: String?, rate: Double) async throws(ReadAloudFailure) {
    guard let format = await read({ self.opened ? self.format : nil }) else { return }
    let utterance = AVSpeechUtterance(string: text)
    if let voice, !voice.isEmpty { utterance.voice = AVSpeechSynthesisVoice(identifier: voice) }
    setRate(rate)
    let words = Unchecked(utterance)
    try await run { device, feed in
      let converting = Converting(format)
      let synthesizer = device.synthesizer ?? AVSpeechSynthesizer()
      device.synthesizer = synthesizer
      synthesizer.write(words.value) { [weak device] written in
        guard let device else { return }
        guard let pcm = written as? AVAudioPCMBuffer, pcm.frameLength > 0 else { return device.seal(feed) }
        if let converted = converting.convert(pcm) { device.add(converted, to: feed) }
      }
    }
  }

  func enqueuePCM16(_ data: Data, sampleRate: Double) {
    guard data.count >= 2 else { return }
    queue.async {
      guard self.opened, self.connected, let outputFormat = self.format else { return }
      let frameCount = AVAudioFrameCount(data.count / 2)
      guard frameCount > 0,
            let sourceFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: sampleRate, channels: 1, interleaved: true),
            let sourceBuffer = AVAudioPCMBuffer(pcmFormat: sourceFormat, frameCapacity: frameCount) else { return }
      sourceBuffer.frameLength = frameCount
      if let dst = sourceBuffer.int16ChannelData?[0] {
        data.withUnsafeBytes { raw in
          guard let base = raw.baseAddress else { return }
          UnsafeMutableRawPointer(dst).copyMemory(from: base, byteCount: Int(frameCount) * 2)
        }
      }
      if self.streamConverter == nil || self.streamSourceRate != sampleRate {
        self.streamConverter = AVAudioConverter(from: sourceFormat, to: outputFormat)
        self.streamSourceRate = sampleRate
      }
      guard let converter = self.streamConverter,
            let converted = VoiceModeDevice.convert(sourceBuffer, with: converter, to: outputFormat) else { return }
      if !self.engine.isRunning {
        do { try self.engine.start(); self.ran = true } catch { return }
      }
      self.engine.schedule(converted) {}
      if self.engine.isRunning, !self.paused, !self.engine.playerPlaying {
        self.engine.play()
      }
    }
  }

  func clearStreamPlayback() {
    queue.async {
      self.streamEpoch += 1
      if self.connected { self.engine.stopPlayer() }
    }
  }

  func pausePlayback() {
    queue.async {
      guard self.opened else { return }
      self.paused = true
      if self.connected { self.engine.pausePlayer() }
      self.refresh()
    }
  }

  func resumePlayback() {
    queue.async {
      guard self.opened else { return }
      self.paused = false
      self.refresh()
    }
  }

  func setRate(_ rate: Double) {
    let rate = Float(min(2, max(0.5, rate)))
    queue.async { self.engine.setRate(rate) }
  }

  func stopPlayback() {
    queue.async {
      self.synthesizer?.stopSpeaking(at: .immediate)
      self.generation += 1
      self.paused = false
      self.scheduled = []
      let pending = Array(self.waiting.values)
      self.waiting = [:]
      if self.connected { self.engine.stopPlayer() }
      self.refresh()
      for continuation in pending { continuation.resume(returning: true) }
    }
  }

  func settled() async { await read { () } }

  func run(_ start: @escaping @Sendable (VoiceModeDevice, Feed) -> Void) async throws(ReadAloudFailure) {
    let played = await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
      queue.async {
        guard self.opened else { return continuation.resume(returning: true) }
        self.nextId += 1
        let feed = Feed(generation: self.generation, id: self.nextId)
        self.waiting[feed.id] = continuation
        self.refresh()
        start(self, feed)
      }
    }
    guard played else { throw .failed("That audio couldn’t be played.") }
  }

  func add(_ buffer: AVAudioPCMBuffer, to feed: Feed) {
    let sound = Unchecked(buffer)
    queue.async { self.schedule(sound.value, for: feed) }
  }

  func seal(_ feed: Feed) { queue.async { self.end(feed) } }

  private func schedule(_ buffer: AVAudioPCMBuffer, for feed: Feed) {
    guard opened, connected, feed.generation == generation, waiting[feed.id] != nil else { return }
    for slice in VoiceAudioDecoder.slices(buffer, seconds: Self.sliceSeconds) {
      feed.outstanding += 1
      let item = Scheduled(feed: feed, buffer: slice)
      scheduled.append(item)
      put(item)
    }
    if engine.isRunning, !paused, !engine.playerPlaying { engine.play() }
  }

  private func end(_ feed: Feed) {
    guard !feed.closed else { return }
    feed.closed = true
    if feed.outstanding == 0 { finish(feed.id) }
  }

  private func handle(_ event: VoiceEngineEvent) {
    switch event {
    case .interrupted: report(.interrupted)
    case .reset: report(.failed)
    case .configurationChanged, .routeChanged: rebuild()
    }
  }

  private func read<T>(_ value: @escaping @Sendable () -> T) async -> T {
    let boxed = await withCheckedContinuation { (continuation: CheckedContinuation<Unchecked<T>, Never>) in
      queue.async { continuation.resume(returning: Unchecked(value())) }
    }
    return boxed.value
  }

  private func begin(capture: @escaping @Sendable (AVAudioPCMBuffer) -> Void, ended: @escaping @Sendable (VoiceAudioEnd) -> Void) -> Result<Void, DictationRecorderFailure> {
    shut()
    do throws(DictationRecorderFailure) {
      activated = true
      try engine.activate()
      try engine.enableVoiceProcessing()
      let input = engine.inputFormat
      guard input.sampleRate > 0, input.channelCount > 0 else { throw .noMicrophone }
      let rate = engine.outputRate
      guard let format = AVAudioFormat(standardFormatWithSampleRate: rate > 0 ? rate : 48_000, channels: 1) else { throw .failed }
      engine.connect(format)
      connected = true
      tap.open(capture)
      install(input)
      self.format = format
      self.ended = ended
      opened = true
      engine.observe { [weak self] event in
        guard let self else { return }
        self.queue.async { self.handle(event) }
      }
      return .success(())
    } catch {
      shut()
      return .failure(error)
    }
  }

  private func shut() {
    synthesizer?.stopSpeaking(at: .immediate)
    let pending = Array(waiting.values)
    waiting = [:]
    scheduled = []
    generation += 1
    epoch += 1
    tap.close()
    engine.unobserve()
    if connected { engine.stopPlayer() }
    if tapFormat != nil { engine.removeTap() }
    if activated { engine.stop() }
    if connected { engine.disconnect() }
    if activated { engine.deactivate() }
    activated = false
    connected = false
    opened = false
    listening = false
    paused = false
    ran = false
    tapFormat = nil
    format = nil
    streamConverter = nil
    streamSourceRate = 0
    ended = nil
    for continuation in pending { continuation.resume(returning: true) }
  }

  private func install(_ input: AVAudioFormat) {
    let tap = tap
    engine.installTap(input) { tap.receive($0) }
    tapFormat = input
  }

  private func put(_ item: Scheduled) {
    let epoch = epoch
    let sent = Unchecked(item)
    engine.schedule(item.buffer) { [weak self] in
      guard let self else { return }
      self.queue.async { self.played(sent.value, epoch) }
    }
  }

  private func played(_ item: Scheduled, _ at: Int) {
    guard at == epoch, let index = scheduled.firstIndex(where: { $0 === item }) else { return }
    scheduled.remove(at: index)
    item.feed.outstanding -= 1
    if item.feed.closed && item.feed.outstanding == 0 { finish(item.feed.id) }
  }

  private func finish(_ id: Int) {
    guard let continuation = waiting.removeValue(forKey: id) else { return }
    refresh()
    continuation.resume(returning: true)
  }

  private func refresh() {
    guard opened else { return }
    let run = listening || (!waiting.isEmpty && !paused)
    if run, !engine.isRunning {
      do { try engine.start() } catch { return report(ran ? .failed : .notStarted) }
      ran = true
    } else if !run, engine.isRunning {
      engine.pause()
    }
    if engine.isRunning, !paused, !scheduled.isEmpty, !engine.playerPlaying { engine.play() }
  }

  private func rebuild() {
    guard opened else { return }
    let input = engine.inputFormat
    if engine.isRunning, let tapFormat, tapFormat == input { return }
    epoch += 1
    engine.stopPlayer()
    if tapFormat != nil { engine.removeTap() }
    tapFormat = nil
    guard input.sampleRate > 0, input.channelCount > 0 else { return report(.noMicrophone) }
    install(input)
    for item in scheduled { put(item) }
    refresh()
  }

  private func report(_ end: VoiceAudioEnd) {
    let ended = ended
    self.ended = nil
    ended?(end)
  }

  final class Feed: @unchecked Sendable {
    let generation: Int
    let id: Int
    var outstanding = 0
    var closed = false

    init(generation: Int, id: Int) {
      self.generation = generation
      self.id = id
    }
  }

  private final class Scheduled {
    let feed: Feed
    let buffer: AVAudioPCMBuffer

    init(feed: Feed, buffer: AVAudioPCMBuffer) {
      self.feed = feed
      self.buffer = buffer
    }
  }

  private struct Unchecked<Value>: @unchecked Sendable {
    let value: Value
    init(_ value: Value) { self.value = value }
  }

  private final class Tap: @unchecked Sendable {
    private let lock = NSLock()
    private var capture: (@Sendable (AVAudioPCMBuffer) -> Void)?
    private var on = false

    func open(_ capture: @escaping @Sendable (AVAudioPCMBuffer) -> Void) { lock.withLock { self.capture = capture; on = false } }
    func listen(_ on: Bool) { lock.withLock { self.on = on } }
    func close() { lock.withLock { capture = nil; on = false } }

    func receive(_ buffer: AVAudioPCMBuffer) {
      let capture = lock.withLock { on ? self.capture : nil }
      capture?(buffer)
    }
  }

  private final class Converting: @unchecked Sendable {
    private let format: AVAudioFormat
    private var converter: AVAudioConverter?
    private var ramped = 0

    init(_ format: AVAudioFormat) { self.format = format }

    func convert(_ pcm: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
      if converter?.inputFormat != pcm.format { converter = AVAudioConverter(from: pcm.format, to: format) }
      guard let converter, let converted = VoiceModeDevice.convert(pcm, with: converter, to: format) else { return nil }
      ramped = VoiceAudioDecoder.ramp(converted, from: ramped)
      return converted
    }
  }

  fileprivate static func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter, to format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let room = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 64
    guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: room) else { return nil }
    nonisolated(unsafe) var pending: AVAudioPCMBuffer? = buffer
    var problem: NSError?
    converter.convert(to: output, error: &problem) { _, status in
      guard let next = pending else {
        status.pointee = .noDataNow
        return nil
      }
      pending = nil
      status.pointee = .haveData
      return next
    }
    return problem == nil && output.frameLength > 0 ? output : nil
  }
}

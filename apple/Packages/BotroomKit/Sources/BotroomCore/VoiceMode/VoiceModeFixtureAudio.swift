#if DEBUG
import AVFoundation
import Foundation

public final class VoiceModeFixtureAudio: VoiceModeAudio, @unchecked Sendable {
  public enum Part: Sendable { case file(URL), silence(Double) }

  private let lock = NSLock()
  private let parts: [Part]
  private let speed: Double
  private var current: MicrophonePermission
  private let allows: Bool
  private var feeding: Task<Void, Never>?
  private var listening = false
  private var paused = false
  private var playback: Task<Void, Never>?
  private var waiting: CheckedContinuation<Void, Never>?
  public private(set) var spoken: [String] = []
  public private(set) var played = 0

  public init(_ parts: [Part], permission: MicrophonePermission = .granted, allows: Bool = true, speed: Double = 1) {
    self.parts = parts
    self.speed = speed
    current = permission
    self.allows = allows
  }

  static func requested(_ arguments: [String] = ProcessInfo.processInfo.arguments) -> VoiceModeFixtureAudio? {
    guard let index = arguments.firstIndex(of: "--native-home-fixture-voice"), arguments.indices.contains(index + 1) else { return nil }
    let microphone = arguments.firstIndex(of: "--native-home-fixture-microphone").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
    return VoiceModeFixtureAudio([.silence(0.4), .file(URL(filePath: arguments[index + 1]))],
                                 permission: microphone == "denied" ? .denied : microphone == "ask" || microphone == "refuse" ? .undetermined : .granted,
                                 allows: microphone != "refuse")
  }

  public var permission: MicrophonePermission { lock.withLock { current } }

  public func requestPermission() async -> Bool {
    lock.withLock {
      current = allows ? .granted : .denied
      return allows
    }
  }

  public func open(capture: @escaping @Sendable (AVAudioPCMBuffer) -> Void, ended: @escaping @Sendable (VoiceAudioEnd) -> Void) async throws(DictationRecorderFailure) {
    close()
    let parts = parts, speed = speed
    let task = Task.detached { [weak self] in
      guard let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1) else { return }
      let size: AVAudioFrameCount = 512
      let clock = ContinuousClock()
      var due = clock.now
      var queue = parts
      var reader: AVAudioFile?
      var quiet: AVAudioFramePosition = 0
      while !Task.isCancelled {
        guard let self else { return }
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: size) else { return }
        buffer.frameLength = size
        buffer.floatChannelData?[0].update(repeating: 0, count: Int(size))
        if self.lock.withLock({ self.listening }) {
          if reader == nil && quiet <= 0, !queue.isEmpty {
            switch queue.removeFirst() {
            case .file(let url): reader = try? AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false)
            case .silence(let seconds): quiet = AVAudioFramePosition(seconds * format.sampleRate)
            }
          }
          if let file = reader {
            if let chunk = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: size), (try? file.read(into: chunk, frameCount: size)) != nil, chunk.frameLength > 0,
               let source = chunk.floatChannelData?[0] {
              buffer.floatChannelData?[0].update(from: source, count: Int(chunk.frameLength))
            } else { reader = nil }
          } else if quiet > 0 { quiet -= AVAudioFramePosition(size) }
          capture(buffer)
        }
        due = due.advanced(by: .seconds(Double(size) / format.sampleRate / speed))
        try? await Task.sleep(until: due, clock: clock)
      }
    }
    lock.withLock { feeding = task }
  }

  public func listen(_ on: Bool) { lock.withLock { listening = on } }

  public func close() {
    stopPlayback()
    lock.withLock {
      feeding?.cancel()
      feeding = nil
      listening = false
    }
  }

  public func play(_ data: Data, rate: Double) async throws(ReadAloudFailure) {
    lock.withLock { played += 1 }
    await hold(1.2 / speed)
  }

  public func speak(_ text: String, voice: String?, rate: Double) async throws(ReadAloudFailure) {
    lock.withLock { spoken.append(text) }
    await hold(VoiceModeAudios.playback(text) / speed)
  }

  public func pausePlayback() { lock.withLock { paused = true } }
  public func resumePlayback() { lock.withLock { paused = false } }
  public func setRate(_ rate: Double) {}

  public func stopPlayback() {
    let pending = lock.withLock { () -> CheckedContinuation<Void, Never>? in
      playback?.cancel()
      playback = nil
      paused = false
      defer { waiting = nil }
      return waiting
    }
    pending?.resume()
  }

  private func hold(_ seconds: Double) async {
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      let task = Task { [weak self] in
        var left = seconds
        while left > 0, !Task.isCancelled {
          try? await Task.sleep(for: .milliseconds(50))
          if self?.lock.withLock({ self?.paused }) != true { left -= 0.05 }
        }
        guard let self, !Task.isCancelled else { return }
        self.lock.withLock { () -> CheckedContinuation<Void, Never>? in defer { self.waiting = nil }; return self.waiting }?.resume()
      }
      lock.withLock {
        waiting = continuation
        playback = task
      }
    }
  }
}
#endif

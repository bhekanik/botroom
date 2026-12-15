#if DEBUG
import AVFoundation
import Foundation

final class FixtureInput: DictationInput {
  private let file: URL
  private let state: FixtureMicrophone

  init(file: URL, permission: MicrophonePermission = .granted, allows: Bool = true, missing: Bool = false) {
    self.file = file
    state = FixtureMicrophone(permission: permission, allows: allows, missing: missing)
  }

  static func requested(_ arguments: [String] = ProcessInfo.processInfo.arguments) -> FixtureInput? {
    func value(_ name: String) -> String? {
      guard let index = arguments.firstIndex(of: name), arguments.indices.contains(index + 1) else { return nil }
      return arguments[index + 1]
    }
    guard let path = value("--native-home-fixture-dictation") else { return nil }
    let microphone = value("--native-home-fixture-microphone")
    return FixtureInput(file: URL(filePath: path),
                        permission: microphone == "denied" ? .denied : microphone == "ask" || microphone == "refuse" ? .undetermined : .granted,
                        allows: microphone != "refuse", missing: microphone == "missing")
  }

  var permission: MicrophonePermission { state.permission }

  func requestPermission() async -> Bool { state.answer() }

  func start(_ encoder: DictationEncoder, onEnd: @escaping @Sendable (DictationRecorderEnd) -> Void) async throws(DictationRecorderFailure) {
    guard !state.missing else { throw .noMicrophone }
    guard let reader = try? AVAudioFile(forReading: file) else { throw .failed }
    state.play(Task.detached {
      let format = reader.processingFormat
      let size: AVAudioFrameCount = 1024
      let clock = ContinuousClock()
      var due = clock.now
      while !Task.isCancelled {
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: size) else { return }
        if reader.framePosition < reader.length { try? reader.read(into: buffer, frameCount: size) }
        if buffer.frameLength == 0 {
          buffer.frameLength = size
          buffer.floatChannelData?[0].update(repeating: 0, count: Int(size))
        }
        encoder.append(buffer)
        due = due.advanced(by: .seconds(Double(buffer.frameLength) / format.sampleRate))
        try? await Task.sleep(until: due, clock: clock)
      }
    })
  }

  func stop() async { state.play(nil) }
}

private final class FixtureMicrophone: @unchecked Sendable {
  private let lock = NSLock()
  private var current: MicrophonePermission
  private let allows: Bool
  let missing: Bool
  private var playing: Task<Void, Never>?

  init(permission: MicrophonePermission, allows: Bool, missing: Bool) {
    current = permission
    self.allows = allows
    self.missing = missing
  }

  var permission: MicrophonePermission { lock.withLock { current } }

  func answer() -> Bool {
    lock.withLock {
      current = allows ? .granted : .denied
      return allows
    }
  }

  func play(_ task: Task<Void, Never>?) {
    lock.withLock {
      playing?.cancel()
      playing = task
    }
  }
}
#endif

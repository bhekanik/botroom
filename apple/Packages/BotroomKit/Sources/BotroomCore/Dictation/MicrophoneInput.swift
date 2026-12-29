import AVFoundation
import Foundation

final class MicrophoneInput: DictationInput {
  private let device = MicrophoneDevice()

  var permission: MicrophonePermission {
    switch AVAudioApplication.shared.recordPermission {
    case .granted: .granted
    case .denied: .denied
    default: .undetermined
    }
  }

  func requestPermission() async -> Bool { await AVAudioApplication.requestRecordPermission() }

  func start(_ encoder: DictationEncoder, onEnd: @escaping @Sendable (DictationRecorderEnd) -> Void) async throws(DictationRecorderFailure) {
    try await device.start(encoder, onEnd: onEnd)
  }

  func stop() async { await device.stop() }
}

private actor MicrophoneDevice {
  private var engine: AVAudioEngine?
  private var encoder: DictationEncoder?
  private var onEnd: (@Sendable (DictationRecorderEnd) -> Void)?
  private var watching: [Task<Void, Never>] = []

  func start(_ encoder: DictationEncoder, onEnd: @escaping @Sendable (DictationRecorderEnd) -> Void) throws(DictationRecorderFailure) {
    stop()
    #if os(macOS)
    guard AVCaptureDevice.default(for: .audio) != nil else { throw .noMicrophone }
    #else
    do {
      try VoiceAudioOwnership.sessionQueue.sync {
        try AVAudioSession.sharedInstance().setCategory(.record, mode: .default, options: [.allowBluetoothHFP])
        try AVAudioSession.sharedInstance().setActive(true)
      }
    } catch { throw .failed }
    #endif
    let engine = AVAudioEngine()
    self.engine = engine
    self.encoder = encoder
    self.onEnd = onEnd
    do throws(DictationRecorderFailure) { try run(engine, encoder) } catch {
      stop()
      throw error
    }
    watch(engine)
  }

  func stop() {
    for task in watching { task.cancel() }
    watching = []
    guard let engine else { return }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    self.engine = nil
    encoder = nil
    onEnd = nil
    #if os(iOS)
    VoiceAudioOwnership.sessionQueue.sync {
      let session = AVAudioSession.sharedInstance()
      guard session.category == .record else { return }
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
    #endif
  }

  private func run(_ engine: AVAudioEngine, _ encoder: DictationEncoder) throws(DictationRecorderFailure) {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else { throw .noMicrophone }
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { @Sendable buffer, _ in encoder.append(buffer) }
    engine.prepare()
    do { try engine.start() } catch { throw .failed }
  }

  private func watch(_ engine: AVAudioEngine) {
    let id = ObjectIdentifier(engine)
    watching.append(Task { [weak self] in
      for await _ in NotificationCenter.default.notifications(named: .AVAudioEngineConfigurationChange).map({ _ in () }) {
        await self?.reconfigured(id)
      }
    })
    #if os(iOS)
    watching.append(Task { [weak self] in
      for await began in NotificationCenter.default.notifications(named: AVAudioSession.interruptionNotification).map({
        ($0.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
      }) where began { await self?.end(.interrupted, id) }
    })
    watching.append(Task { [weak self] in
      for await _ in NotificationCenter.default.notifications(named: AVAudioSession.mediaServicesWereResetNotification).map({ _ in () }) {
        await self?.end(.failed, id)
      }
    })
    #endif
  }

  private func reconfigured(_ id: ObjectIdentifier) {
    guard let engine, ObjectIdentifier(engine) == id, let encoder, !engine.isRunning else { return }
    do throws(DictationRecorderFailure) { try run(engine, encoder) } catch { end(.interrupted, id) }
  }

  private func end(_ reason: DictationRecorderEnd, _ id: ObjectIdentifier) {
    guard let engine, ObjectIdentifier(engine) == id else { return }
    onEnd?(reason)
  }
}

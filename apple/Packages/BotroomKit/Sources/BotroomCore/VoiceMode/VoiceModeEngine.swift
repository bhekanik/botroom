import AVFoundation
import Foundation
import os

public enum VoiceAudioOwnership {
  package static let sessionQueue = DispatchQueue(label: "botroom.audio.session", qos: .userInitiated)
  private static let lock = OSAllocatedUnfairLock(initialState: false)

  public static var callKitActive: Bool {
    get { lock.withLock { $0 } }
    set { lock.withLock { $0 = newValue } }
  }
}

enum VoiceEngineEvent: Equatable, Sendable { case configurationChanged, routeChanged, interrupted, reset }

protocol VoiceModeEngine: AnyObject {
  var isRunning: Bool { get }
  var inputFormat: AVAudioFormat { get }
  var outputRate: Double { get }
  var playerPlaying: Bool { get }
  func activate() throws(DictationRecorderFailure)
  func deactivate()
  func enableVoiceProcessing() throws(DictationRecorderFailure)
  func connect(_ format: AVAudioFormat)
  func disconnect()
  func installTap(_ format: AVAudioFormat, _ receive: @escaping @Sendable (AVAudioPCMBuffer) -> Void)
  func removeTap()
  func start() throws
  func pause()
  func stop()
  func schedule(_ buffer: AVAudioPCMBuffer, _ played: @escaping @Sendable () -> Void)
  func play()
  func pausePlayer()
  func stopPlayer()
  func setRate(_ rate: Float)
  func observe(_ handler: @escaping @Sendable (VoiceEngineEvent) -> Void)
  func unobserve()
}

final class VoiceModeHardware: VoiceModeEngine {
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let pitch = AVAudioUnitTimePitch()
  private var attached = false
  private var observers: [NSObjectProtocol] = []

  var isRunning: Bool { engine.isRunning }
  var inputFormat: AVAudioFormat { engine.inputNode.outputFormat(forBus: 0) }
  var outputRate: Double { engine.outputNode.outputFormat(forBus: 0).sampleRate }
  var playerPlaying: Bool { player.isPlaying }

  func activate() throws(DictationRecorderFailure) {
    #if os(macOS)
    guard AVCaptureDevice.default(for: .audio) != nil else { throw .noMicrophone }
    #else
    do {
      try VoiceAudioOwnership.sessionQueue.sync {
        guard !VoiceAudioOwnership.callKitActive else { return }
        try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try AVAudioSession.sharedInstance().setActive(true)
      }
    } catch { throw .failed }
    #endif
  }

  func deactivate() {
    #if os(iOS)
    VoiceAudioOwnership.sessionQueue.sync {
      let session = AVAudioSession.sharedInstance()
      guard !VoiceAudioOwnership.callKitActive, session.mode == .voiceChat else { return }
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
    #endif
  }

  func enableVoiceProcessing() throws(DictationRecorderFailure) {
    do { try engine.inputNode.setVoiceProcessingEnabled(true) } catch { throw .failed }
  }

  func connect(_ format: AVAudioFormat) {
    if !attached {
      engine.attach(player)
      engine.attach(pitch)
      pitch.bypass = abs(pitch.rate - 1.0) < 0.001
      attached = true
    }
    engine.connect(player, to: pitch, format: format)
    engine.connect(pitch, to: engine.mainMixerNode, format: format)
  }

  func disconnect() {
    guard attached else { return }
    engine.detach(player)
    engine.detach(pitch)
    attached = false
  }

  func installTap(_ format: AVAudioFormat, _ receive: @escaping @Sendable (AVAudioPCMBuffer) -> Void) {
    engine.inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in receive(buffer) }
  }

  func removeTap() { engine.inputNode.removeTap(onBus: 0) }

  func start() throws {
    engine.prepare()
    try engine.start()
  }

  func pause() { engine.pause() }
  func stop() { engine.stop() }

  func schedule(_ buffer: AVAudioPCMBuffer, _ played: @escaping @Sendable () -> Void) {
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { _ in played() }
  }

  func play() { player.play() }
  func pausePlayer() { player.pause() }
  func stopPlayer() { player.stop() }
  func setRate(_ rate: Float) {
    pitch.rate = rate
    pitch.bypass = abs(rate - 1.0) < 0.001
  }

  func observe(_ handler: @escaping @Sendable (VoiceEngineEvent) -> Void) {
    unobserve()
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { _ in handler(.configurationChanged) })
    #if os(iOS)
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) { note in
      let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt).flatMap(AVAudioSession.RouteChangeReason.init(rawValue:))
      if let reason, Self.moves.contains(reason) { handler(.routeChanged) }
    })
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { note in
      if (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue { handler(.interrupted) }
    })
    observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: nil) { _ in handler(.reset) })
    #endif
  }

  #if os(iOS)
  private static let moves: Set<AVAudioSession.RouteChangeReason> = [.newDeviceAvailable, .oldDeviceUnavailable, .override, .routeConfigurationChange]
  #endif

  func unobserve() {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers = []
  }
}

import AVFAudio
import Foundation
import Observation

@MainActor
@Observable
final class WatchRecorder: NSObject, AVAudioRecorderDelegate {
  let session = WatchSessionManager()
  private(set) var startedAt: Date?
  private(set) var activeMode: WatchRecordingKind?
  private(set) var errorMessage: String?
  private(set) var isStarting = false
  private var recorder: AVAudioRecorder?
  private var activeRecording: (id: UUID, startedAt: Date, botId: String?, kind: WatchRecordingKind)?

  override init() {
    super.init()
    session.queuePending()
  }

  func start(mode: WatchRecordingKind = .voiceNote, botId explicitBotId: String? = nil) async {
    guard recorder == nil, !isStarting else { return }
    isStarting = true
    defer { isStarting = false }
    guard await AVAudioApplication.requestRecordPermission() else {
      errorMessage = "Allow microphone access in Watch Settings to talk or record."
      return
    }
    var pending: WatchRecording?
    do {
      try WatchRecording.ensureDirectory()
      let id = UUID()
      session.activeRecordingId = id
      let url = WatchRecording.directory.appendingPathComponent(id.uuidString).appendingPathExtension("m4a")
      let audio = AVAudioSession.sharedInstance()
      try audio.setCategory(.record, mode: .default)
      try await audio.activate()
      let recorder = try AVAudioRecorder(url: url, settings: [
        AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
        AVSampleRateKey: 16_000,
        AVNumberOfChannelsKey: 1,
        AVEncoderBitRateKey: 32_000,
      ])
      recorder.delegate = self
      recorder.isMeteringEnabled = true
      let now = Date()
      let targetBotId = explicitBotId ?? session.activeBotId
      let item = WatchRecording(id: id, startedAt: now, duration: 0, botId: targetBotId, kind: mode)
      pending = item
      let maxDuration: TimeInterval = mode == .voiceTurn ? 120 : 4 * 3600
      guard recorder.prepareToRecord(), recorder.record(forDuration: maxDuration) else {
        throw RecordingError.unavailable
      }
      try item.save()
      self.recorder = recorder
      activeRecording = (id, now, targetBotId, mode)
      activeMode = mode
      startedAt = now
      errorMessage = nil
    } catch {
      pending?.remove()
      session.activeRecordingId = nil
      activeMode = nil
      errorMessage = "Couldn't start recording: \(error.localizedDescription)"
      try? AVAudioSession.sharedInstance().setActive(false)
    }
  }

  func dismissError() {
    errorMessage = nil
    session.dismissTransferError()
  }

  func currentLevel() -> Float {
    guard let recorder, recorder.isRecording else { return 0 }
    recorder.updateMeters()
    let db = recorder.averagePower(forChannel: 0)
    let clamped = max(-60, min(0, db))
    return (clamped + 60) / 60
  }

  func stop() {
    guard let recorder, let activeRecording else { return }
    let duration = recorder.currentTime
    recorder.delegate = nil
    recorder.stop()
    self.recorder = nil
    self.activeRecording = nil
    activeMode = nil
    startedAt = nil
    try? AVAudioSession.sharedInstance().setActive(false)
    if activeRecording.kind == .voiceTurn && duration < 0.35 {
      session.activeRecordingId = nil
      WatchRecording(
        id: activeRecording.id,
        startedAt: activeRecording.startedAt,
        duration: 0,
        botId: activeRecording.botId,
        kind: activeRecording.kind
      ).remove()
      session.refreshPendingCount()
      errorMessage = "Hold a moment longer to speak."
      return
    }
    do {
      let saved = WatchRecording(
        id: activeRecording.id,
        startedAt: activeRecording.startedAt,
        duration: duration,
        botId: activeRecording.botId,
        kind: activeRecording.kind
      )
      try saved.save()
      session.activeRecordingId = nil
      if saved.kind == .voiceTurn {
        session.sendVoiceTurn(saved)
      } else {
        session.queuePending()
      }
    } catch {
      session.activeRecordingId = nil
      errorMessage = "Saved on Watch, but couldn't queue transfer: \(error.localizedDescription)"
    }
  }

  func discard() {
    guard let recorder, let activeRecording else { return }
    recorder.delegate = nil
    recorder.stop()
    self.recorder = nil
    self.activeRecording = nil
    activeMode = nil
    startedAt = nil
    session.activeRecordingId = nil
    try? AVAudioSession.sharedInstance().setActive(false)
    WatchRecording(
      id: activeRecording.id,
      startedAt: activeRecording.startedAt,
      duration: 0,
      botId: activeRecording.botId,
      kind: activeRecording.kind
    ).remove()
    session.refreshPendingCount()
  }

  func interrupted() {
    guard recorder != nil else { return }
    stop()
    errorMessage = "Recording stopped when the mic was interrupted. Audio so far was saved."
  }

  nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
    Task { @MainActor in
      guard self.recorder != nil else { return }
      self.stop()
      if !flag {
        self.errorMessage = "Recording ended unexpectedly. Captured audio was saved."
      }
    }
  }

  private enum RecordingError: LocalizedError {
    case unavailable
    var errorDescription: String? { "The Watch microphone was unavailable." }
  }
}

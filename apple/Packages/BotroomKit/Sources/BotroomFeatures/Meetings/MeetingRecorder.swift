import AVFoundation
import Foundation
import Observation

@MainActor
@Observable
public final class MeetingRecorder: NSObject {
  public private(set) static weak var installed: MeetingRecorder?

  public private(set) var isRecording = false
  public private(set) var startedAt: Date?
  public private(set) var elapsedSeconds: Int = 0
  public private(set) var level: Double = 0
  public private(set) var activeBotName: String?
  public private(set) var lastError: String?

  public var onLiveActivityChange: (@MainActor (_ botName: String?, _ startedAt: Date?) -> Void)?

  @ObservationIgnored private var recorder: AVAudioRecorder?
  @ObservationIgnored private var fileURL: URL?
  @ObservationIgnored private var timerTask: Task<Void, Never>?

  public func install() {
    Self.installed = self
  }

  public func start(botName: String) async -> Bool {
    guard !isRecording else { return true }
    lastError = nil
    let allowed = await requestPermission()
    guard allowed else {
      lastError = "Allow microphone access in Settings to record meetings."
      return false
    }
    #if os(iOS)
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
      try session.setActive(true)
    } catch {
      lastError = "Could not activate microphone session."
      return false
    }
    #endif
    let url = FileManager.default.temporaryDirectory
      .appendingPathComponent("botroom-meeting-\(UUID().uuidString.lowercased()).m4a")
    let settings: [String: Any] = [
      AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
      AVSampleRateKey: 16_000,
      AVNumberOfChannelsKey: 1,
      AVEncoderBitRateKey: 32_000,
      AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
    ]
    do {
      let rec = try AVAudioRecorder(url: url, settings: settings)
      rec.isMeteringEnabled = true
      guard rec.record() else {
        lastError = "Could not start audio recording."
        return false
      }
      recorder = rec
      fileURL = url
      startedAt = Date()
      elapsedSeconds = 0
      activeBotName = botName
      isRecording = true
      onLiveActivityChange?(botName, startedAt)
      startTicker()
      return true
    } catch {
      lastError = "Could not start audio recording."
      return false
    }
  }

  public func stop() -> (data: Data, durationSec: Int)? {
    guard isRecording else { return nil }
    let duration = max(1, Int(Date().timeIntervalSince(startedAt ?? Date()).rounded()))
    recorder?.stop()
    recorder = nil
    let url = fileURL
    fileURL = nil
    cleanupState()
    guard let url else { return nil }
    defer { try? FileManager.default.removeItem(at: url) }
    guard let data = try? Data(contentsOf: url), !data.isEmpty else { return nil }
    return (data, duration)
  }

  public func discard() {
    recorder?.stop()
    recorder = nil
    if let url = fileURL {
      try? FileManager.default.removeItem(at: url)
    }
    fileURL = nil
    cleanupState()
  }

  private func cleanupState() {
    timerTask?.cancel()
    timerTask = nil
    isRecording = false
    startedAt = nil
    elapsedSeconds = 0
    level = 0
    activeBotName = nil
    onLiveActivityChange?(nil, nil)
    #if os(iOS)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    #endif
  }

  private func startTicker() {
    timerTask?.cancel()
    timerTask = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(250))
        guard let self, self.isRecording else { break }
        if let start = self.startedAt {
          self.elapsedSeconds = max(0, Int(Date().timeIntervalSince(start)))
        }
        if let rec = self.recorder {
          rec.updateMeters()
          let power = rec.averagePower(forChannel: 0)
          self.level = max(0, min(1, Double((power + 50) / 50)))
        }
      }
    }
  }

  private func requestPermission() async -> Bool {
    #if os(iOS)
    await withCheckedContinuation { continuation in
      AVAudioApplication.requestRecordPermission { granted in
        continuation.resume(returning: granted)
      }
    }
    #else
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return true
    case .notDetermined:
      return await withCheckedContinuation { continuation in
        AVCaptureDevice.requestAccess(for: .audio) { granted in
          continuation.resume(returning: granted)
        }
      }
    default: return false
    }
    #endif
  }
}

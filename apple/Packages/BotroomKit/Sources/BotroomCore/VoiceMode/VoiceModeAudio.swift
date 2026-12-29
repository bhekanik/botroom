import AVFoundation
import Foundation

public enum VoiceAudioEnd: Equatable, Sendable { case interrupted, failed, noMicrophone, notStarted }

public protocol ReadAloudRoute: AnyObject, Sendable {
  func play(_ data: Data, rate: Double) async throws(ReadAloudFailure)
  func speak(_ text: String, voice: String?, rate: Double) async throws(ReadAloudFailure)
  func pausePlayback()
  func resumePlayback()
  func stopPlayback()
  func setRate(_ rate: Double)
}

public protocol VoiceModeAudio: ReadAloudRoute {
  var permission: MicrophonePermission { get }
  var supportsRealtimeStreaming: Bool { get }
  func requestPermission() async -> Bool
  func open(capture: @escaping @Sendable (AVAudioPCMBuffer) -> Void, ended: @escaping @Sendable (VoiceAudioEnd) -> Void) async throws(DictationRecorderFailure)
  func listen(_ on: Bool)
  func enqueuePCM16(_ data: Data, sampleRate: Double)
  func finishStreamPlayback()
  func clearStreamPlayback()
  func close()
}

public extension VoiceModeAudio {
  var supportsRealtimeStreaming: Bool { false }
  func enqueuePCM16(_ data: Data, sampleRate: Double) {}
  func finishStreamPlayback() {}
  func clearStreamPlayback() { stopPlayback() }
}

public enum VoiceModeAudios {
  public static func device() -> any VoiceModeAudio {
    #if DEBUG
    if let fixture = VoiceModeFixtureAudio.requested() { return fixture }
    #endif
    return VoiceModeDevice()
  }

  static func playback(_ text: String) -> Double { max(0.6, Double(text.split(separator: " ").count) * 0.32) }
}

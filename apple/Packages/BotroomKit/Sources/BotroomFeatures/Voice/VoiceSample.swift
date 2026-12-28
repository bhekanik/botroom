import AVFoundation
import BotroomCore

final class VoiceSample: VoiceSampling {
  private let speech = AVSpeechSynthesizer()
  private var player: AVAudioPlayer?
  #if os(iOS)
  private let session = PlaybackSession(.sample)
  #endif

  func speak(_ words: String, rate: Double) async -> Bool {
    guard await ready() else { return false }
    let utterance = AVSpeechUtterance(string: words)
    if let id = UserDefaults.standard.string(forKey: DeviceVoicePreference.key), !id.isEmpty { utterance.voice = AVSpeechSynthesisVoice(identifier: id) }
    utterance.rate = min(AVSpeechUtteranceMaximumSpeechRate, max(AVSpeechUtteranceMinimumSpeechRate, AVSpeechUtteranceDefaultSpeechRate * Float(rate)))
    speech.speak(utterance)
    return true
  }

  func play(_ audio: Data, rate: Double) async -> Bool {
    guard await ready() else { return false }
    guard let player = try? await PlaybackSession.prepare(audio, rate: rate) else {
      if !Task.isCancelled { stop() }
      return false
    }
    self.player = player
    guard player.play() else { stop(); return false }
    return true
  }

  func stop() {
    player?.stop()
    player = nil
    speech.stopSpeaking(at: .immediate)
    #if os(iOS)
    session.deactivate()
    #endif
  }

  private func ready() async -> Bool {
    guard !Task.isCancelled else { return false }
    stop()
    #if os(iOS)
    do { try await session.activate() } catch { return false }
    #endif
    return !Task.isCancelled
  }
}

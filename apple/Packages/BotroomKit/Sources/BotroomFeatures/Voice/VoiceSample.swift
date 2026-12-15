import AVFoundation
import BotroomCore

final class VoiceSample: VoiceSampling {
  private let speech = AVSpeechSynthesizer()
  private var player: AVAudioPlayer?

  func speak(_ words: String, rate: Double) {
    stop()
    ready()
    let utterance = AVSpeechUtterance(string: words)
    if let id = UserDefaults.standard.string(forKey: DeviceVoicePreference.key), !id.isEmpty { utterance.voice = AVSpeechSynthesisVoice(identifier: id) }
    utterance.rate = min(AVSpeechUtteranceMaximumSpeechRate, max(AVSpeechUtteranceMinimumSpeechRate, AVSpeechUtteranceDefaultSpeechRate * Float(rate)))
    speech.speak(utterance)
  }

  func play(_ audio: Data, rate: Double) -> Bool {
    stop()
    ready()
    guard let player = try? AVAudioPlayer(data: audio) else { return false }
    player.enableRate = true
    player.rate = Float(min(2, max(0.5, rate)))
    self.player = player
    return player.play()
  }

  func stop() {
    let played = player != nil || speech.isSpeaking
    player?.stop()
    player = nil
    speech.stopSpeaking(at: .immediate)
    #if os(iOS)
    if played { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    #endif
  }

  private func ready() {
    #if os(iOS)
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
    try? AVAudioSession.sharedInstance().setActive(true)
    #endif
  }
}

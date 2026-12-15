import AVFAudio
import Foundation
import Observation

@MainActor
@Observable
final class WatchSpeaker: NSObject, AVSpeechSynthesizerDelegate {
  private(set) var isSpeaking = false
  private(set) var speakingTurnId: String?
  var autoSpeak: Bool {
    didSet {
      UserDefaults.standard.set(autoSpeak, forKey: "watch.autoSpeak")
      if !autoSpeak { stop() }
    }
  }

  private let synthesizer = AVSpeechSynthesizer()

  override init() {
    if UserDefaults.standard.object(forKey: "watch.autoSpeak") == nil {
      self.autoSpeak = true
    } else {
      self.autoSpeak = UserDefaults.standard.bool(forKey: "watch.autoSpeak")
    }
    super.init()
    synthesizer.delegate = self
  }

  func speak(_ rawText: String, turnId: String? = nil) {
    let cleaned = Self.cleanForSpeech(rawText)
    guard !cleaned.isEmpty else { return }
    if synthesizer.isSpeaking {
      synthesizer.stopSpeaking(at: .immediate)
    }
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
    try? session.setActive(true)
    let utterance = AVSpeechUtterance(string: cleaned)
    utterance.rate = AVSpeechUtteranceDefaultSpeechRate * 1.04
    utterance.prefersAssistiveTechnologySettings = false
    speakingTurnId = turnId
    isSpeaking = true
    synthesizer.speak(utterance)
  }

  func stop() {
    if synthesizer.isSpeaking || synthesizer.isPaused {
      synthesizer.stopSpeaking(at: .immediate)
    }
    isSpeaking = false
    speakingTurnId = nil
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    Task { @MainActor in
      self.isSpeaking = false
      self.speakingTurnId = nil
    }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    Task { @MainActor in
      self.isSpeaking = false
      self.speakingTurnId = nil
    }
  }

  private static func cleanForSpeech(_ markdown: String) -> String {
    var text = markdown
    text = text.replacingOccurrences(of: #"```[\s\S]*?```"#, with: " ", options: .regularExpression)
    text = text.replacingOccurrences(of: #"`([^`]+)`"#, with: "$1", options: .regularExpression)
    text = text.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]+\)"#, with: "$1", options: .regularExpression)
    text = text.replacingOccurrences(of: #"[*_~#]+"#, with: "", options: .regularExpression)
    text = text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

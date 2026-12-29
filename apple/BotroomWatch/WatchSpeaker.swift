import AVFAudio
import Foundation
import Observation

@MainActor
@Observable
final class WatchSpeaker: NSObject, AVSpeechSynthesizerDelegate {
  private var playback: (turnId: String, utterance: AVSpeechUtterance)?
  var isSpeaking: Bool { playback != nil }
  var speakingTurnId: String? { playback?.turnId }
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
    synthesizer.usesApplicationAudioSession = false
    synthesizer.delegate = self
  }

  func speak(_ rawText: String, turnId: String) {
    let cleaned = Self.cleanForSpeech(rawText)
    guard !cleaned.isEmpty else { return }
    let utterance = AVSpeechUtterance(string: cleaned)
    utterance.rate = AVSpeechUtteranceDefaultSpeechRate * 1.04
    utterance.prefersAssistiveTechnologySettings = false
    if isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
    playback = (turnId, utterance)
    synthesizer.speak(utterance)
  }

  func stop() {
    guard isSpeaking else { return }
    playback = nil
    synthesizer.stopSpeaking(at: .immediate)
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    ended(utterance)
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    ended(utterance)
  }

  private nonisolated func ended(_ utterance: AVSpeechUtterance) {
    let id = ObjectIdentifier(utterance)
    Task { @MainActor [weak self] in
      guard let self, let playback, ObjectIdentifier(playback.utterance) == id else { return }
      self.playback = nil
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

import AVFoundation
import Foundation

final class VoiceCapture: @unchecked Sendable {
  private let lock = NSLock()
  private var encoder: DictationEncoder?
  private var frames = 0.0
  private let onLevel: @Sendable (Double, Double) -> Void
  let detector: VoiceSpeechDetector

  init(onLevel: @escaping @Sendable (Double, Double) -> Void, onSpeech: @escaping @Sendable (Double, Double) -> Void) {
    self.onLevel = onLevel
    detector = VoiceSpeechDetector(onSpeech: onSpeech)
  }

  func take(_ next: DictationEncoder?) -> DictationEncoder? {
    lock.withLock {
      defer { encoder = next }
      return encoder
    }
  }

  func receive(_ buffer: AVAudioPCMBuffer) {
    guard buffer.frameLength > 0, buffer.format.sampleRate > 0 else { return }
    let (encoder, at) = lock.withLock { () -> (DictationEncoder?, Double) in
      frames += Double(buffer.frameLength) / buffer.format.sampleRate * 1000
      return (encoder, frames)
    }
    encoder?.append(buffer)
    detector.append(buffer)
    onLevel(DictationEncoder.level(buffer), at)
  }
}

import AVFoundation
import BotroomCore
import Foundation

@MainActor
final class PlaybackSession {
  private static weak var owner: PlaybackSession?
  private let start: @Sendable () throws -> Void
  private let end: @Sendable () -> Void
  private var request = 0
  private var active = false

  init(start: @escaping @Sendable () throws -> Void, end: @escaping @Sendable () -> Void) {
    self.start = start
    self.end = end
  }

  func activate() async throws {
    try Task.checkCancellation()
    if Self.owner === self, active { return }
    request &+= 1
    let mine = request
    active = false
    Self.owner = self
    do {
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
        VoiceAudioOwnership.sessionQueue.async { [start] in
          continuation.resume(with: Result { try start() })
        }
      }
      try Task.checkCancellation()
      guard mine == request, Self.owner === self else { throw CancellationError() }
      active = true
    } catch {
      if mine == request { deactivate() }
      throw error
    }
  }

  static func prepare(_ data: Data, rate: Double = 1) async throws -> AVAudioPlayer {
    try Task.checkCancellation()
    let session = owner
    let request = session?.request
    let player: AVAudioPlayer = try await withCheckedThrowingContinuation { done in
      VoiceAudioOwnership.sessionQueue.async {
        do {
          let player = try AVAudioPlayer(data: data)
          player.enableRate = true
          player.rate = Float(min(2, max(0.5, rate)))
          guard player.prepareToPlay() else { throw ReadAloudFailure.failed("That audio couldn’t be played.") }
          done.resume(returning: player)
        } catch {
          done.resume(throwing: error)
        }
      }
    }
    try Task.checkCancellation()
    guard session === owner, request == session?.request else { throw CancellationError() }
    return player
  }

  func interrupted() {
    active = false
  }

  func deactivate() {
    request &+= 1
    active = false
    guard Self.owner === self else { return }
    Self.owner = nil
    VoiceAudioOwnership.sessionQueue.async(execute: end)
  }
}

#if os(iOS)
extension PlaybackSession {
  enum Mode: Sendable { case listen, sample, preview }

  convenience init(_ mode: Mode) {
    self.init {
      guard !VoiceAudioOwnership.callKitActive else { throw CancellationError() }
      let session = AVAudioSession.sharedInstance()
      switch mode {
      case .listen: try session.setCategory(.playback, mode: .spokenAudio, policy: .longFormAudio, options: [])
      case .sample: try session.setCategory(.playback, mode: .spokenAudio)
      case .preview: try session.setCategory(.playback, mode: .spokenAudio, options: [.mixWithOthers])
      }
      try session.setActive(true)
    } end: {
      let session = AVAudioSession.sharedInstance()
      guard !VoiceAudioOwnership.callKitActive, session.category == .playback else { return }
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
}
#endif

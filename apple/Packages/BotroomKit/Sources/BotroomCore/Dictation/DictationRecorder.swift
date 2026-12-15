import AVFoundation
import Foundation

protocol DictationInput: AnyObject, Sendable {
  var permission: MicrophonePermission { get }
  func requestPermission() async -> Bool
  func start(_ encoder: DictationEncoder, onEnd: @escaping @Sendable (DictationRecorderEnd) -> Void) async throws(DictationRecorderFailure)
  func stop() async
}

@MainActor
final class DictationRecorder: DictationRecording {
  private let input: any DictationInput
  private let folder: URL
  private var attempt = 0
  private var encoder: DictationEncoder?
  private var limit: Task<Void, Never>?
  private var line: Task<Void, Never>?

  init(input: any DictationInput, folder: URL = DictationFolder.caches) {
    self.input = input
    self.folder = folder
  }

  var permission: MicrophonePermission { input.permission }

  func start(maxSeconds: Double, onLevel: @escaping @MainActor (Double) -> Void,
             onEnd: @escaping @MainActor (DictationRecorderEnd) -> Void) async throws(DictationRecorderFailure) {
    attempt += 1
    let mine = attempt
    switch input.permission {
    case .granted: break
    case .denied: throw .denied
    case .undetermined:
      let allowed = await input.requestPermission()
      guard mine == attempt else { throw .cancelled }
      guard allowed else { throw .denied }
    }
    guard let encoder = try? DictationEncoder(folder: folder, onLevel: { [weak self] level in
      Task { @MainActor in
        guard let self, mine == self.attempt, self.encoder != nil else { return }
        onLevel(level)
      }
    }) else { throw .failed }
    self.encoder = encoder
    let input = input
    let ended: @Sendable (DictationRecorderEnd) -> Void = { [weak self] end in
      Task { @MainActor in
        guard let self, mine == self.attempt, self.encoder != nil else { return }
        onEnd(end)
      }
    }
    let failure = await inLine { () async -> DictationRecorderFailure? in
      do throws(DictationRecorderFailure) {
        try await input.start(encoder, onEnd: ended)
        return nil
      } catch { return error }
    }
    guard mine == attempt else {
      encoder.discard()
      throw .cancelled
    }
    if let failure {
      encoder.discard()
      self.encoder = nil
      throw failure
    }
    limit = Task { [weak self] in
      try? await Task.sleep(for: .seconds(maxSeconds))
      guard !Task.isCancelled, let self, mine == self.attempt, self.encoder != nil else { return }
      onEnd(.limit)
    }
  }

  func stop() async throws(DictationRecorderFailure) -> DictationClip {
    let mine = attempt
    guard let encoder = take() else { throw .cancelled }
    let input = input
    await inLine { await input.stop() }
    guard mine == attempt else {
      encoder.discard()
      throw .cancelled
    }
    return try encoder.finish()
  }

  func cancel() {
    attempt += 1
    let dropped = take()
    let input = input
    Task {
      await inLine { await input.stop() }
      dropped?.discard()
    }
  }

  private func inLine<Value: Sendable>(_ work: @escaping @Sendable () async -> Value) async -> Value {
    let previous = line
    let next = Task {
      await previous?.value
      return await work()
    }
    line = Task { _ = await next.value }
    return await next.value
  }

  private func take() -> DictationEncoder? {
    limit?.cancel()
    limit = nil
    defer { encoder = nil }
    return encoder
  }
}

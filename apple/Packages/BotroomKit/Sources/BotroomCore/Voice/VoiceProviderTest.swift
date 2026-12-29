import Foundation
import Observation

@MainActor
public protocol VoiceSampling: AnyObject {
  func speak(_ words: String, rate: Double) async -> Bool
  func play(_ audio: Data, rate: Double) async -> Bool
  func stop()
}

@MainActor @Observable
public final class VoiceProviderTest {
  public enum Phase: Equatable, Sendable { case idle, working, recording }
  public struct Result: Equatable, Sendable {
    public let ok: Bool
    public let message: String
  }

  public static let phrase = "This is how I will read your replies."
  public static let voiceModeOn = "Stop voice mode to test a voice."
  static let clipSeconds = 8.0

  public private(set) var phase = Phase.idle
  public private(set) var result: Result?

  private let account: ServiceAccount
  private let context: @MainActor () -> String?
  private let sample: any VoiceSampling
  private let makeRecorder: @MainActor () -> any DictationRecording
  private let busy: @MainActor () -> Bool
  @ObservationIgnored private var recorder: (any DictationRecording)?
  @ObservationIgnored private var work: Task<Void, Never>?
  @ObservationIgnored private var run = 0

  init(account: ServiceAccount, context: @escaping @MainActor () -> String?, sample: any VoiceSampling,
       makeRecorder: @escaping @MainActor () -> any DictationRecording = DictationStore.deviceRecorder, busy: @escaping @MainActor () -> Bool = { false }) {
    self.account = account
    self.context = context
    self.sample = sample
    self.makeRecorder = makeRecorder
    self.busy = busy
  }

  public var blocked: Bool { busy() }

  private func free() -> Bool {
    guard phase == .idle else { return false }
    guard !busy() else {
      result = Result(ok: false, message: Self.voiceModeOn)
      return false
    }
    return true
  }

  public func speak(_ provider: VoiceProvider) {
    guard free() else { return }
    if provider.builtIn {
      device(rate: 1, played: "Playing with the voice on this device.")
      return
    }
    listen(provider: provider.id, rate: 1, played: "\(provider.label) answered. Playing it now.")
  }

  public func preview(engine: String, rate: Double) {
    guard free() else { return }
    if engine == "browser" {
      device(rate: rate, played: nil)
    } else { listen(provider: nil, rate: rate, played: nil) }
  }

  public func record(_ provider: VoiceProvider) {
    guard free() else { return }
    let mine = begin()
    let recorder = makeRecorder()
    self.recorder = recorder
    work = Task { [weak self] in
      do throws(DictationRecorderFailure) {
        try await recorder.start(maxSeconds: Self.clipSeconds, onLevel: { _ in }) { [weak self] end in
          guard let self, mine == self.run else { return }
          if end == .limit { self.stopRecording(provider) }
          else { self.recorder?.cancel(); self.finish(mine, false, DictationCopy.microphoneFailed) }
        }
      } catch {
        if error != .cancelled { self?.finish(mine, false, Self.words(error)) }
        return
      }
      guard let self else { return }
      if mine == self.run { self.phase = .recording } else { recorder.cancel() }
    }
  }

  public func stopRecording(_ provider: VoiceProvider) {
    guard phase == .recording, let recorder else { return }
    let mine = run
    phase = .working
    self.recorder = nil
    work = Task { [weak self] in
      let clip: DictationClip
      do throws(DictationRecorderFailure) { clip = try await recorder.stop() } catch {
        if error != .cancelled { self?.finish(mine, false, Self.words(error)) }
        return
      }
      guard let self, mine == self.run else { return }
      guard let context = self.context() else { return self.finish(mine, false, Self.notReady) }
      let reply = await VoiceClient(http: self.account.http).transcribe(clip, address: self.account.address, cookie: self.account.cookie, context: context, chatId: nil, provider: provider.id)
      guard mine == self.run, self.account.isCurrent() else { return }
      switch reply {
      case .signedOut: self.cancel(); self.account.onSignedOut()
      case .failed(let failure): self.finish(mine, false, failure.message)
      case .words(let text):
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        self.finish(mine, true, words.isEmpty ? "\(provider.label) answered but heard no speech. Try again closer to the microphone." : "Heard: “\(words)”")
      }
    }
  }

  public func cancel() {
    run &+= 1
    work?.cancel()
    work = nil
    recorder?.cancel()
    recorder = nil
    sample.stop()
    phase = .idle
    result = nil
  }

  private static let notReady = "Not ready yet. Try again in a moment."

  private func device(rate: Double, played: String?) {
    let mine = begin()
    work = Task { [weak self] in
      guard let self, mine == self.run, self.account.isCurrent() else { return }
      let ok = await self.sample.speak(Self.phrase, rate: rate)
      self.finishPlayback(mine, ok, played)
    }
  }

  private func finishPlayback(_ mine: Int, _ ok: Bool, _ message: String?) {
    guard mine == run else { return }
    guard account.isCurrent() else { return cancel() }
    finish(mine, ok, ok ? message : "Could not play this audio. Try again.")
  }

  private func listen(provider: String?, rate: Double, played: String?) {
    let mine = begin()
    guard let context = context() else { return finish(mine, false, Self.notReady) }
    work = Task { [weak self, account] in
      do throws(ReadAloudFailure) {
        let audio = try await VoiceClient(http: account.http).speak(Self.phrase, address: account.address, cookie: account.cookie, context: context, chatId: nil, provider: provider)
        guard let self, mine == self.run, account.isCurrent() else { return }
        switch audio {
        case .device(let reason): self.finish(mine, false, reason ?? "Botroom did not return audio. Try again.")
        case .audio(let data):
          let ok = await self.sample.play(data, rate: rate)
          self.finishPlayback(mine, ok, played)
        }
      } catch {
        guard let self, mine == self.run, account.isCurrent() else { return }
        switch error {
        case .signedOut: self.cancel(); account.onSignedOut()
        case .failed(let message): self.finish(mine, false, message)
        }
      }
    }
  }

  private func begin() -> Int {
    run &+= 1
    phase = .working
    result = nil
    return run
  }

  private func finish(_ mine: Int, _ ok: Bool, _ message: String?) {
    guard mine == run else { return }
    work = nil
    recorder = nil
    phase = .idle
    result = message.map { Result(ok: ok, message: $0) }
  }

  private static func words(_ failure: DictationRecorderFailure) -> String {
    switch failure {
    case .denied: DictationCopy.denied
    case .noMicrophone: DictationCopy.noMicrophone
    case .failed, .cancelled: DictationCopy.microphoneFailed
    }
  }
}

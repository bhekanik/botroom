import AVFoundation
import Foundation
import SoundAnalysis

public final class VoiceSpeechDetector: @unchecked Sendable {
  public static let frameMs = 31.25
  public static let windowSeconds = 0.5
  public static let loadWaitMs = 4000.0

  private let lock = NSLock()
  private let queue = DispatchQueue(label: "botroom.voice.speech")
  private let onSpeech: @Sendable (Double, Double) -> Void
  private let makeRequest: @Sendable () -> SNRequest?
  private var analyzer: SNAudioStreamAnalyzer?
  private var observer: Observer?
  private var format: AVAudioFormat?
  private var stream = 0
  private var position: AVAudioFramePosition = 0
  private var following = false
  private var heardMs = 0.0
  private var slow = false
  private var closed = false
  private var waiting: CheckedContinuation<Bool, Never>?
  private var waitTimer: DispatchWorkItem?

  public init(onSpeech: @escaping @Sendable (Double, Double) -> Void, makeRequest: @escaping @Sendable () -> SNRequest? = VoiceSpeechDetector.classifier) {
    self.onSpeech = onSpeech
    self.makeRequest = makeRequest
  }

  public static func classifier() -> SNRequest? {
    guard let request = try? SNClassifySoundRequest(classifierIdentifier: .version1) else { return nil }
    request.windowDuration = CMTime(seconds: windowSeconds, preferredTimescale: 48_000)
    request.overlapFactor = 1 - frameMs / 1000 / windowSeconds
    return request
  }

  public func follow(_ on: Bool) {
    lock.withLock {
      stream += 1
      following = on
      format = nil
      position = 0
    }
    queue.async { [weak self] in self?.drop() }
    settle(false)
  }

  public func hearing() async -> Bool {
    settle(false)
    let ready = lock.withLock { following && !closed && !slow }
    guard ready else { return false }
    return await withCheckedContinuation { continuation in
      let timer = DispatchWorkItem { [weak self] in
        guard let self else { return }
        self.lock.withLock { self.slow = true }
        self.settle(false)
      }
      lock.withLock {
        waiting = continuation
        waitTimer = timer
      }
      queue.asyncAfter(deadline: .now() + Self.loadWaitMs / 1000, execute: timer)
    }
  }

  public func append(_ buffer: AVAudioPCMBuffer) {
    guard buffer.frameLength > 0 else { return }
    let ticket = lock.withLock { () -> (stream: Int, at: AVAudioFramePosition, fresh: Bool)? in
      guard following, !closed else { return nil }
      let fresh = format != buffer.format
      if fresh {
        format = buffer.format
        position = 0
      }
      let at = position
      position += AVAudioFramePosition(buffer.frameLength)
      return (stream, at, fresh)
    }
    guard let ticket, let copy = Self.copy(buffer) else { return }
    let format = buffer.format
    queue.async { [weak self] in
      guard let self, self.lock.withLock({ self.stream == ticket.stream && !self.closed }) else { return }
      if ticket.fresh { self.start(format, stream: ticket.stream) }
      self.analyzer?.analyze(copy, atAudioFramePosition: ticket.at)
    }
  }

  public func close() {
    lock.withLock {
      closed = true
      following = false
    }
    queue.async { [weak self] in self?.drop() }
    settle(false)
  }

  private func drop() {
    analyzer = nil
    observer = nil
  }

  private func start(_ format: AVAudioFormat, stream current: Int) {
    drop()
    let observer = Observer { [weak self] probability in self?.frame(probability, stream: current) }
    let analyzer = SNAudioStreamAnalyzer(format: format)
    guard let request = makeRequest(), (try? analyzer.add(request, withObserver: observer)) != nil else {
      lock.withLock { slow = true }
      return settle(false)
    }
    self.analyzer = analyzer
    self.observer = observer
  }

  private func frame(_ probability: Double, stream id: Int) {
    let at: Double? = lock.withLock {
      guard following, stream == id, !closed else { return nil }
      slow = false
      heardMs += Self.frameMs
      return heardMs
    }
    guard let at else { return }
    settle(true)
    onSpeech(probability, at)
  }

  private func settle(_ hearing: Bool) {
    let (continuation, timer) = lock.withLock { () -> (CheckedContinuation<Bool, Never>?, DispatchWorkItem?) in
      defer { waiting = nil; waitTimer = nil }
      return (waiting, waitTimer)
    }
    timer?.cancel()
    continuation?.resume(returning: hearing)
  }

  private static func copy(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    guard let copy = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength) else { return nil }
    copy.frameLength = buffer.frameLength
    let channels = Int(buffer.format.channelCount)
    let frames = Int(buffer.frameLength)
    if let source = buffer.floatChannelData, let target = copy.floatChannelData {
      for channel in 0..<channels { target[channel].update(from: source[channel], count: frames) }
    } else if let source = buffer.int16ChannelData, let target = copy.int16ChannelData {
      for channel in 0..<channels { target[channel].update(from: source[channel], count: frames) }
    } else { return nil }
    return copy
  }

  private final class Observer: NSObject, SNResultsObserving {
    let onSpeech: @Sendable (Double) -> Void
    init(onSpeech: @escaping @Sendable (Double) -> Void) { self.onSpeech = onSpeech }

    func request(_ request: SNRequest, didProduce result: SNResult) {
      guard let result = result as? SNClassificationResult else { return }
      onSpeech(result.classification(forIdentifier: "speech")?.confidence ?? 0)
    }
  }
}

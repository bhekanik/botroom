import AVFoundation
import Foundation
import Testing
@testable import BotroomCore

enum VoiceClip {
  static var speech: URL { Bundle.module.url(forResource: "speech", withExtension: "wav", subdirectory: "Fixtures")! }

  static func buffers(_ parts: [(URL?, Double)], rate: Double = 48_000, noise: Float = 0.005) throws -> [AVAudioPCMBuffer] {
    let format = try #require(AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1))
    var samples: [Float] = []
    var x: UInt64 = 42
    for (url, seconds) in parts {
      if let url {
        let file = try AVAudioFile(forReading: url)
        let source = try #require(AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)))
        try file.read(into: source)
        let converter = try #require(AVAudioConverter(from: file.processingFormat, to: format))
        let output = try #require(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(Double(file.length) * rate / file.processingFormat.sampleRate) + 1024))
        nonisolated(unsafe) var pending: AVAudioPCMBuffer? = source
        var problem: NSError?
        converter.convert(to: output, error: &problem) { _, status in
          guard let next = pending else { status.pointee = .endOfStream; return nil }
          pending = nil
          status.pointee = .haveData
          return next
        }
        samples += Array(UnsafeBufferPointer(start: output.floatChannelData![0], count: Int(output.frameLength)))
      } else {
        for _ in 0..<Int(seconds * rate) {
          x = (x &* 1_664_525 &+ 1_013_904_223) % 4_294_967_296
          samples.append(noise * Float(Double(x) / 4_294_967_296 * 2 - 1))
        }
      }
    }
    let size = 1024
    return stride(from: 0, to: samples.count, by: size).compactMap { start in
      let count = min(size, samples.count - start)
      guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)) else { return nil }
      buffer.frameLength = AVAudioFrameCount(count)
      buffer.floatChannelData![0].update(from: Array(samples[start..<(start + count)]), count: count)
      return buffer
    }
  }
}

private final class Frames: @unchecked Sendable {
  private let lock = NSLock()
  private var list: [(Double, Double)] = []
  func add(_ probability: Double, _ at: Double) { lock.withLock { list.append((probability, at)) } }
  var all: [(probability: Double, at: Double)] { lock.withLock { list.map { ($0.0, $0.1) } } }
}

@Suite struct VoiceSpeechDetectorTests {
  @Test func theTapNeverWaitsWhileTheClassifierLoads() async throws {
    let gate = DispatchSemaphore(value: 0)
    let detector = VoiceSpeechDetector(onSpeech: { _, _ in }, makeRequest: {
      gate.wait()
      return VoiceSpeechDetector.classifier()
    })
    detector.follow(true)
    let buffers = try VoiceClip.buffers([(nil, 0.3)])
    let frames = Frames()
    let feeding = Task.detached {
      for buffer in buffers { detector.append(buffer) }
      detector.follow(true)
      frames.add(1, 0)
    }
    let deadline = ContinuousClock.now + .seconds(10)
    while frames.all.isEmpty && ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
    #expect(!frames.all.isEmpty, "append and follow return while the classifier is still loading")
    gate.signal()
    gate.signal()
    await feeding.value
    detector.close()
  }

  private func analyse(_ parts: [(URL?, Double)]) async throws -> [(probability: Double, at: Double)] {
    let frames = Frames()
    let detector = VoiceSpeechDetector { frames.add($0, $1) }
    detector.follow(true)
    let buffers = try VoiceClip.buffers(parts)
    let total = buffers.reduce(0.0) { $0 + Double($1.frameLength) / 48 }
    for buffer in buffers { detector.append(buffer) }
    let expected = Int((total - VoiceSpeechDetector.windowSeconds * 1000) / VoiceSpeechDetector.frameMs)
    let deadline = ContinuousClock.now + .seconds(20)
    while frames.all.count < expected, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
    detector.close()
    return frames.all
  }

  @Test func theRecordedSentenceIsSpeechAndItsEndIsHeardWithinTheWebsThresholds() async throws {
    let frames = try await analyse([(nil, 1), (VoiceClip.speech, 0), (nil, 2.5)])
    #expect(frames.count > 100)
    #expect(zip(frames, frames.dropFirst()).allSatisfy { abs($1.at - $0.at - VoiceSpeechDetector.frameMs) < 0.01 }, "time is the audio that was read")
    var detector = SilenceDetector(SilenceOptions.speech)
    var heardAt: Double?, endAt: Double?
    let lag = VoiceSpeechDetector.windowSeconds * 1000 - VoiceSpeechDetector.frameMs
    for frame in frames {
      let event = detector.push(frame.probability, at: frame.at)
      if detector.heard, heardAt == nil { heardAt = frame.at + lag }
      if event == .silence, endAt == nil { endAt = frame.at + lag }
    }
    let speechEnds = 1000 + 2661.0
    let heard = try #require(heardAt, "the sentence must be heard")
    let end = try #require(endAt, "the end of the sentence must be heard")
    #expect(heard > 1000 && heard < 1000 + 900, "heard at \(heard) ms")
    #expect(end > speechEnds + 600 && end < speechEnds + 1700, "the turn ended at \(end) ms")
    print("S513 detector: heard \(heard - 1000) ms after the sentence began, the turn ended \(end - speechEnds) ms after it ended")
  }

  @Test func roomNoiseIsNotSpeech() async throws {
    let frames = try await analyse([(nil, 4)])
    var detector = SilenceDetector(SilenceOptions.speech)
    for frame in frames { _ = detector.push(frame.probability, at: frame.at) }
    #expect(!frames.isEmpty && !detector.heard)
    #expect(frames.allSatisfy { $0.probability < SilenceOptions.speech.speechLevel })
  }

  @Test func itHearsOnlyOnceAFrameOfThisMicrophoneWasRead() async throws {
    let detector = VoiceSpeechDetector { _, _ in }
    detector.follow(true)
    let buffers = try VoiceClip.buffers([(VoiceClip.speech, 0)])
    async let hearing = detector.hearing()
    try await Task.sleep(for: .milliseconds(50))
    for buffer in buffers.prefix(30) { detector.append(buffer) }
    #expect(await hearing)
    detector.follow(false)
    #expect(await detector.hearing() == false)
    detector.close()
  }
}

@Suite struct VoiceReplyFeedTests {
  @Test func itSpeaksEachFinishedSentenceOnceAndTheRestWhenTheRunEnds() {
    var said = 0
    var spoken: [String] = []
    for (text, done) in [("It went through", false), ("It went through on the 3rd. The receipt", false),
                         ("It went through on the 3rd. The receipt is in Library.", false), ("It went through on the 3rd. The receipt is in Library. Anything else", true)] {
      let next = VoiceReplyFeed.nextSpeech(said: said, text: text, done: done)
      said = next.said
      if !next.speak.isEmpty { spoken.append(next.speak) }
    }
    #expect(spoken == ["It went through on the 3rd.", "The receipt is in Library. Anything else"], "a sentence ends only at a stop followed by a space, as on the web")
  }

  @Test func onlyRepliesAfterTheSendAndTheLiveTextAreRead() {
    let old = VoiceReply(key: "a", text: "Old reply.")
    let fresh = VoiceReply(key: "b", text: "New reply.")
    #expect(VoiceReplyFeed.runText([old, fresh], live: "Still writ", newestSeen: "a", seen: ["a"]) == "New reply.\n\nStill writ")
    #expect(VoiceReplyFeed.runText([old, fresh], live: "New", newestSeen: "a", seen: ["a"]) == "New reply.")
    #expect(VoiceReplyFeed.runText([fresh], live: nil, newestSeen: "a", seen: ["a"]).isEmpty)
    #expect(VoiceReplyFeed.nextSpeech(said: 0, text: "```\ncode\n```\nDone.", done: true).speak == "Here is a 1-line code snippet.\n\nDone.")
    #expect(VoiceReplyFeed.nextSpeech(said: 0, text: "Dr. Smith arrives at 14:30", done: false).speak.isEmpty)
    #expect(VoiceReplyFeed.stableMarkdownPrefix("Before.\n\n```rust\nfn x() {", done: false) == "Before.\n")
    #expect(VoiceReplyFeed.stableMarkdownPrefix("Before.\n\n| A | B |\n|---|---|\n| 1 | 2 |", done: false) == "Before.\n")
  }
}

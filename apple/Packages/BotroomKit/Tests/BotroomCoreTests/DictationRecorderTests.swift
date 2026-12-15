import AVFoundation
import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct DictationRecorderTests {
  private let folder = FileManager.default.temporaryDirectory.appending(path: "dictation-\(UUID().uuidString)", directoryHint: .isDirectory)

  private func sample(seconds: Double = 1, rate: Double = 44_100) throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appending(path: "dictation-source-\(UUID().uuidString)", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appending(path: "sample.wav")
    let format = try #require(AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 2, interleaved: false))
    let file = try AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 2,
                                                          AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false], commonFormat: .pcmFormatFloat32, interleaved: false)
    let count = AVAudioFrameCount(seconds * rate)
    let buffer = try #require(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count))
    buffer.frameLength = count
    for channel in 0..<2 {
      let samples = try #require(buffer.floatChannelData?[channel])
      for index in 0..<Int(count) { samples[index] = Float(sin(Double(index) * 2 * .pi * 220 / rate) * 0.2) }
    }
    try file.write(from: buffer)
    file.close()
    return url
  }

  private var leftovers: [String] { (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] }

  @Test func aRecordingIsSixteenKilohertzMonoAACAndLeavesNoFile() async throws {
    let recorder = DictationRecorder(input: FixtureInput(file: try sample()), folder: folder)
    var levels: [Double] = []
    try await recorder.start(maxSeconds: 120, onLevel: { levels.append($0) }, onEnd: { _ in })
    try await Task.sleep(for: .milliseconds(900))
    #expect(leftovers.count == 1)
    let clip = try await recorder.stop()
    #expect(clip.milliseconds > 600 && clip.milliseconds < 4000)
    #expect(clip.data.count >= 1000 && clip.data.count < 100_000)
    #expect(clip.data.dropFirst(4).prefix(4) == Data("ftyp".utf8))
    #expect(levels.contains { $0 > 0.3 } && levels.allSatisfy { (0...1).contains($0) })
    #expect(leftovers.isEmpty)
    let copy = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).m4a")
    defer { try? FileManager.default.removeItem(at: copy) }
    try clip.data.write(to: copy)
    let file = try AVAudioFile(forReading: copy)
    #expect(file.fileFormat.sampleRate == 16_000 && file.fileFormat.channelCount == 1)
    #expect(file.fileFormat.streamDescription.pointee.mFormatID == kAudioFormatMPEG4AAC)
    #expect(abs(Double(file.length) / 16 - clip.milliseconds) < 250)
  }

  @Test func theLimitReportsOnceAndTheRecordingIsStillThere() async throws {
    let recorder = DictationRecorder(input: FixtureInput(file: try sample()), folder: folder)
    var ends: [DictationRecorderEnd] = []
    try await recorder.start(maxSeconds: 0.7, onLevel: { _ in }, onEnd: { ends.append($0) })
    let deadline = ContinuousClock.now + .seconds(10)
    while ends.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
    #expect(ends == [.limit])
    #expect(try await recorder.stop().milliseconds > 300)
  }

  @Test func cancelClosesTheMicrophoneAndDeletesTheRecording() async throws {
    let recorder = DictationRecorder(input: FixtureInput(file: try sample()), folder: folder)
    try await recorder.start(maxSeconds: 120, onLevel: { _ in }, onEnd: { _ in })
    recorder.cancel()
    let deadline = ContinuousClock.now + .seconds(10)
    while !leftovers.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
    #expect(leftovers.isEmpty)
    await #expect(throws: DictationRecorderFailure.cancelled) { try await recorder.stop() }
    try await recorder.start(maxSeconds: 120, onLevel: { _ in }, onEnd: { _ in })
    try await Task.sleep(for: .milliseconds(200))
    #expect(try await recorder.stop().milliseconds > 0)
  }

  @Test func permissionAndAMissingMicrophoneFailBeforeAnythingIsWritten() async throws {
    let file = try sample(seconds: 0.1)
    let cases: [(FixtureInput, DictationRecorderFailure)] = [
      (FixtureInput(file: file, permission: .denied), .denied),
      (FixtureInput(file: file, permission: .undetermined, allows: false), .denied),
      (FixtureInput(file: file, missing: true), .noMicrophone),
      (FixtureInput(file: file.appendingPathExtension("gone")), .failed),
    ]
    for (input, failure) in cases {
      let recorder = DictationRecorder(input: input, folder: folder)
      await #expect(throws: failure) { try await recorder.start(maxSeconds: 1, onLevel: { _ in }, onEnd: { _ in }) }
      #expect(leftovers.isEmpty)
    }
    let asked = DictationRecorder(input: FixtureInput(file: file, permission: .undetermined), folder: folder)
    try await asked.start(maxSeconds: 1, onLevel: { _ in }, onEnd: { _ in })
    #expect(asked.permission == .granted)
    asked.cancel()
  }

  @Test func theLevelIsTheWebsCalibration() {
    #expect(DictationEncoder.level([]) == 0)
    #expect(abs(DictationEncoder.level([Float](repeating: 0.1, count: 256)) - 0.35) < 0.001)
    #expect(DictationEncoder.level([Float](repeating: 0.9, count: 256)) == 1)
  }
}

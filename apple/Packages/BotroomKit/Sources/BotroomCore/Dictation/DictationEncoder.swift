import AVFoundation
import Foundation

final class DictationEncoder: @unchecked Sendable {
  static let sampleRate = 16_000.0
  static let levelWindow = 256

  private let lock = NSLock()
  private let url: URL
  private let target: AVAudioFormat
  private let onLevel: @Sendable (Double) -> Void
  private var file: AVAudioFile?
  private var converter: AVAudioConverter?
  private var frames: AVAudioFramePosition = 0
  private var broken = false

  init(folder: URL, onLevel: @escaping @Sendable (Double) -> Void) throws {
    self.onLevel = onLevel
    guard let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Self.sampleRate, channels: 1, interleaved: false) else {
      throw DictationRecorderFailure.failed
    }
    self.target = target
    #if os(iOS)
    let attributes: [FileAttributeKey: Any]? = [.protectionKey: FileProtectionType.complete]
    #else
    let attributes: [FileAttributeKey: Any]? = nil
    #endif
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: attributes)
    url = folder.appending(path: "\(UUID().uuidString).m4a")
    file = try AVAudioFile(forWriting: url, settings: [
      AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: Self.sampleRate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32_000,
    ], commonFormat: .pcmFormatFloat32, interleaved: false)
  }

  func append(_ buffer: AVAudioPCMBuffer) {
    guard buffer.frameLength > 0 else { return }
    lock.withLock {
      guard let file, !broken else { return }
      do {
        guard let converted = try convert(buffer) else { return }
        try file.write(from: converted)
        frames += AVAudioFramePosition(converted.frameLength)
      } catch { broken = true }
    }
    onLevel(Self.level(buffer))
  }

  func finish() throws(DictationRecorderFailure) -> DictationClip {
    let (frames, broken) = close()
    defer { remove() }
    guard !broken, let data = try? Data(contentsOf: url) else { throw .failed }
    return DictationClip(data: data, milliseconds: Double(frames) / Self.sampleRate * 1000)
  }

  func discard() {
    _ = close()
    remove()
  }

  private func close() -> (AVAudioFramePosition, Bool) {
    lock.withLock {
      file?.close()
      file = nil
      converter = nil
      return (frames, broken)
    }
  }

  private func remove() { try? FileManager.default.removeItem(at: url) }

  private func convert(_ buffer: AVAudioPCMBuffer) throws -> AVAudioPCMBuffer? {
    if buffer.format == target { return buffer }
    if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: target) }
    guard let converter else { throw DictationRecorderFailure.failed }
    let room = AVAudioFrameCount(Double(buffer.frameLength) * Self.sampleRate / buffer.format.sampleRate) + 64
    guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: room) else { throw DictationRecorderFailure.failed }
    nonisolated(unsafe) var pending: AVAudioPCMBuffer? = buffer
    var problem: NSError?
    converter.convert(to: output, error: &problem) { _, status in
      guard let next = pending else {
        status.pointee = .noDataNow
        return nil
      }
      pending = nil
      status.pointee = .haveData
      return next
    }
    if let problem { throw problem }
    return output.frameLength > 0 ? output : nil
  }

  static func level(_ buffer: AVAudioPCMBuffer) -> Double {
    guard let channel = buffer.floatChannelData?[0] else { return 0 }
    let count = min(levelWindow, Int(buffer.frameLength))
    let first = Int(buffer.frameLength) - count
    return level((0..<count).map { channel[first + $0] })
  }

  static func level(_ samples: [Float]) -> Double {
    guard !samples.isEmpty else { return 0 }
    let sum = samples.reduce(0.0) { $0 + Double($1) * Double($1) }
    return min(1, (sum / Double(samples.count)).squareRoot() * 3.5)
  }
}

enum DictationFolder {
  static var caches: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appending(path: "Botroom/dictation", directoryHint: .isDirectory)
  }

  static var voice: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appending(path: "Botroom/voice", directoryHint: .isDirectory)
  }

  static func empty(_ folder: URL) { try? FileManager.default.removeItem(at: folder) }
}

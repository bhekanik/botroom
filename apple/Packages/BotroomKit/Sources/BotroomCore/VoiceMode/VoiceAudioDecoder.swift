import AudioToolbox
import AVFoundation
import Foundation

public enum VoiceAudioDecoder {
  public static let rampMs = 200.0

  public static func decode(_ data: Data, to format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let source = MemorySource(data)
    let box = Unmanaged.passRetained(source)
    defer { box.release() }
    var file: AudioFileID?
    for hint: AudioFileTypeID in [0, kAudioFileMP3Type, kAudioFileWAVEType, kAudioFileM4AType] {
      if AudioFileOpenWithCallbacks(box.toOpaque(), MemorySource.read, nil, MemorySource.size, nil, hint, &file) == noErr, file != nil {
        break
      }
      file = nil
    }
    guard let file else { return nil }
    defer { AudioFileClose(file) }
    var reader: ExtAudioFileRef?
    guard ExtAudioFileWrapAudioFileID(file, false, &reader) == noErr, let reader else { return nil }
    defer { ExtAudioFileDispose(reader) }
    var client = format.streamDescription.pointee
    guard ExtAudioFileSetProperty(reader, kExtAudioFileProperty_ClientDataFormat, UInt32(MemoryLayout<AudioStreamBasicDescription>.size), &client) == noErr else { return nil }
    var chunks: [AVAudioPCMBuffer] = []
    var total: AVAudioFrameCount = 0
    while true {
      guard let chunk = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192) else { return nil }
      chunk.frameLength = chunk.frameCapacity
      var frames = chunk.frameCapacity
      guard ExtAudioFileRead(reader, &frames, chunk.mutableAudioBufferList) == noErr else { return nil }
      if frames == 0 { break }
      chunk.frameLength = frames
      chunks.append(chunk)
      total += frames
      if total > AVAudioFrameCount(format.sampleRate * 600) { return nil }
    }
    guard total > 0, let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: total) else { return nil }
    for chunk in chunks { append(chunk, to: output) }
    return output
  }

  public static func slices(_ buffer: AVAudioPCMBuffer, seconds: Double) -> [AVAudioPCMBuffer] {
    let size = AVAudioFrameCount(max(1, buffer.format.sampleRate * seconds))
    guard buffer.frameLength > size, let source = buffer.floatChannelData else { return [buffer] }
    let channels = Int(buffer.format.channelCount)
    return stride(from: AVAudioFrameCount(0), to: buffer.frameLength, by: Int(size)).compactMap { start in
      let count = min(size, buffer.frameLength - start)
      guard let slice = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: count), let target = slice.floatChannelData else { return nil }
      slice.frameLength = count
      for channel in 0..<channels { target[channel].update(from: source[channel].advanced(by: Int(start)), count: Int(count)) }
      return slice
    }
  }

  public static func append(_ chunk: AVAudioPCMBuffer, to output: AVAudioPCMBuffer) {
    let channels = Int(output.format.channelCount)
    guard let source = chunk.floatChannelData, let target = output.floatChannelData else { return }
    let at = Int(output.frameLength), count = Int(chunk.frameLength)
    for channel in 0..<channels { (target[channel] + at).update(from: source[channel], count: count) }
    output.frameLength += chunk.frameLength
  }

  public static func ramp(_ buffer: AVAudioPCMBuffer, from start: Int) -> Int {
    guard let data = buffer.floatChannelData else { return start }
    let length = Int(buffer.format.sampleRate * rampMs / 1000)
    var index = 0
    while index < Int(buffer.frameLength), start + index < length {
      let gain = Float(start + index) / Float(length)
      for channel in 0..<Int(buffer.format.channelCount) { data[channel][index] *= gain }
      index += 1
    }
    return start + Int(buffer.frameLength)
  }

  private final class MemorySource {
    let data: Data
    init(_ data: Data) { self.data = data }

    static let read: AudioFile_ReadProc = { client, position, count, buffer, actual in
      let source = Unmanaged<MemorySource>.fromOpaque(client).takeUnretainedValue()
      let start = Int(position)
      guard start >= 0, start <= source.data.count else { actual.pointee = 0; return kAudioFileInvalidPacketOffsetError }
      let length = min(Int(count), source.data.count - start)
      source.data.withUnsafeBytes { bytes in
        guard let base = bytes.baseAddress else { return }
        buffer.copyMemory(from: base + start, byteCount: length)
      }
      actual.pointee = UInt32(length)
      return noErr
    }

    static let size: AudioFile_GetSizeProc = { client in
      Int64(Unmanaged<MemorySource>.fromOpaque(client).takeUnretainedValue().data.count)
    }
  }
}

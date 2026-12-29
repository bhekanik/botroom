import AVFoundation
import Foundation

final class PCMStreamResampler: @unchecked Sendable {
  let inputRate: Double
  let outputRate: Double
  private let step: Double
  private var remainderByte: UInt8?
  private var phase: Double = 0
  private var history: [Float] = []
  private var started = false

  init(inputRate: Double, outputRate: Double) {
    self.inputRate = max(1, inputRate)
    self.outputRate = max(1, outputRate)
    self.step = self.inputRate / self.outputRate
  }

  func reset() {
    remainderByte = nil
    phase = 0
    history.removeAll(keepingCapacity: true)
    started = false
  }

  func appendPCM16(_ data: Data) -> [Float] {
    guard !data.isEmpty else { return [] }
    var bytes: [UInt8] = []
    bytes.reserveCapacity(data.count + (remainderByte == nil ? 0 : 1))
    if let carry = remainderByte {
      bytes.append(carry)
      remainderByte = nil
    }
    bytes.append(contentsOf: data)
    if bytes.count % 2 == 1 {
      remainderByte = bytes.removeLast()
    }
    let sampleCount = bytes.count / 2
    guard sampleCount > 0 else { return [] }
    var samples = [Float](repeating: 0, count: sampleCount)
    for i in 0..<sampleCount {
      let lo = UInt16(bytes[i * 2])
      let hi = UInt16(bytes[i * 2 + 1])
      let signed = Int16(bitPattern: lo | (hi << 8))
      samples[i] = Float(signed) / 32768.0
    }
    return process(samples)
  }

  func process(_ samples: [Float]) -> [Float] {
    guard !samples.isEmpty else { return [] }
    if abs(inputRate - outputRate) < 0.5 {
      return samples
    }
    let radius = step > 1.0 ? step * 0.5 : 1.0
    let margin = max(2.0, radius + 1.0)
    let leadPad = Int(ceil(margin))

    var combined: [Float]
    if !started {
      started = true
      let first = samples[0]
      combined = Array(repeating: first, count: leadPad)
      combined.append(contentsOf: samples)
      phase = Double(leadPad)
    } else {
      combined = history
      combined.append(contentsOf: samples)
    }

    let maxPos = Double(combined.count) - margin
    guard maxPos > phase else {
      history = combined
      return []
    }

    let estimated = Int(((maxPos - phase) / step).rounded(.up)) + 2
    var output: [Float] = []
    output.reserveCapacity(max(0, estimated))

    if step > 1.0 {
      while phase < maxPos {
        let start = max(0, Int(floor(phase - radius)))
        let end = min(combined.count - 1, Int(ceil(phase + radius)))
        var acc: Double = 0
        var weightSum: Double = 0
        for idx in start...end {
          let dist = abs(Double(idx) - phase)
          if dist < radius {
            let w = 1.0 - dist / radius
            acc += Double(combined[idx]) * w
            weightSum += w
          }
        }
        let value = weightSum > 0 ? Float(acc / weightSum) : combined[min(combined.count - 1, Int(phase))]
        output.append(max(-1.0, min(1.0, value)))
        phase += step
      }
    } else {
      while phase < maxPos {
        let idx = Int(phase)
        let frac = Float(phase - Double(idx))
        let p0 = combined[max(0, idx - 1)]
        let p1 = combined[idx]
        let p2 = combined[idx + 1]
        let p3 = combined[min(combined.count - 1, idx + 2)]
        let a = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3
        let b = p0 - 2.5 * p1 + 2.0 * p2 - 0.5 * p3
        let c = -0.5 * p0 + 0.5 * p2
        let d = p1
        let value = ((a * frac + b) * frac + c) * frac + d
        output.append(max(-1.0, min(1.0, value)))
        phase += step
      }
    }

    let keepStart = max(0, Int(floor(phase - margin)))
    history = Array(combined[keepStart...])
    phase -= Double(keepStart)
    return output
  }

  static func floatSamples(from buffer: AVAudioPCMBuffer) -> [Float] {
    let frames = Int(buffer.frameLength)
    guard frames > 0 else { return [] }
    let channels = max(1, Int(buffer.format.channelCount))
    if let floatChannels = buffer.floatChannelData {
      var out = [Float](repeating: 0, count: frames)
      if buffer.format.isInterleaved && channels > 1 {
        let src = floatChannels[0]
        let scale = 1.0 / Float(channels)
        for i in 0..<frames {
          var sum: Float = 0
          for ch in 0..<channels { sum += src[i * channels + ch] }
          out[i] = sum * scale
        }
      } else if channels == 1 {
        let src = floatChannels[0]
        for i in 0..<frames { out[i] = src[i] }
      } else {
        let scale = 1.0 / Float(channels)
        for ch in 0..<channels {
          let src = floatChannels[ch]
          for i in 0..<frames { out[i] += src[i] * scale }
        }
      }
      return out
    }
    if let int16Channels = buffer.int16ChannelData {
      var out = [Float](repeating: 0, count: frames)
      if buffer.format.isInterleaved {
        let src = int16Channels[0]
        let scale = 1.0 / (32768.0 * Float(channels))
        for i in 0..<frames {
          var sum: Float = 0
          for ch in 0..<channels { sum += Float(src[i * channels + ch]) }
          out[i] = sum * scale
        }
      } else {
        let scale = 1.0 / (32768.0 * Float(channels))
        for ch in 0..<channels {
          let src = int16Channels[ch]
          for i in 0..<frames { out[i] += Float(src[i]) * scale }
        }
      }
      return out
    }
    return []
  }

  static func encodePCM16(_ samples: [Float]) -> Data {
    guard !samples.isEmpty else { return Data() }
    var data = Data(count: samples.count * 2)
    data.withUnsafeMutableBytes { raw in
      let dst = raw.bindMemory(to: Int16.self)
      for i in 0..<samples.count {
        let clamped = max(-1.0, min(1.0, samples[i]))
        let scaled = clamped >= 1.0 ? 32767 : Int(clamped * 32768.0)
        dst[i] = Int16(clamping: scaled).littleEndian
      }
    }
    return data
  }
}

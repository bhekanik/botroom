@preconcurrency import AVFoundation
import Foundation
import Observation

@MainActor
@Observable
public final class OutboundLiveListenPlayer {
  public private(set) var activeCallId: String?
  public private(set) var statusText: String?

  private var socket: URLSessionWebSocketTask?
  private var receiveTask: Task<Void, Never>?
  private var engine: AVAudioEngine?
  private var playerNode: AVAudioPlayerNode?
  private var format: AVAudioFormat?
  private var sampleRate: Double = 16_000
  private var channelCount: AVAudioChannelCount = 2

  public init() {}

  public func toggle(callId: String, request: URLRequest) {
    if activeCallId == callId {
      stop()
      return
    }
    start(callId: callId, request: request)
  }

  public func start(callId: String, request: URLRequest) {
    stop()
    activeCallId = callId
    statusText = "Connecting live audio…"
    #if os(iOS)
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .voiceChat, options: [.allowBluetoothA2DP])
    try? AVAudioSession.sharedInstance().setActive(true)
    #endif
    configureAudio(sampleRate: sampleRate, channels: channelCount)
    let ws = URLSession.shared.webSocketTask(with: request)
    socket = ws
    ws.resume()
    statusText = "Listening live"
    receiveTask = Task { [weak self] in
      await self?.receiveLoop(ws: ws, callId: callId)
    }
  }

  public func stop() {
    receiveTask?.cancel()
    receiveTask = nil
    socket?.cancel(with: .normalClosure, reason: nil)
    socket = nil
    playerNode?.stop()
    engine?.stop()
    playerNode = nil
    engine = nil
    format = nil
    activeCallId = nil
    statusText = nil
  }

  private func configureAudio(sampleRate: Double, channels: AVAudioChannelCount) {
    playerNode?.stop()
    engine?.stop()
    self.sampleRate = sampleRate
    self.channelCount = channels
    guard let nextFormat = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: channels) else { return }
    let nextEngine = AVAudioEngine()
    let node = AVAudioPlayerNode()
    nextEngine.attach(node)
    nextEngine.connect(node, to: nextEngine.mainMixerNode, format: nextFormat)
    do {
      try nextEngine.start()
      node.play()
      self.engine = nextEngine
      self.playerNode = node
      self.format = nextFormat
    } catch {
      statusText = "Audio output unavailable."
    }
  }

  private func receiveLoop(ws: URLSessionWebSocketTask, callId: String) async {
    while !Task.isCancelled && activeCallId == callId {
      do {
        let message = try await ws.receive()
        switch message {
        case .string(let text):
          handleMetadata(text)
        case .data(let data):
          playPCM16(data)
        @unknown default:
          break
        }
      } catch {
        if activeCallId == callId {
          stop()
        }
        return
      }
    }
  }

  private func handleMetadata(_ text: String) {
    guard let data = text.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    let rate = (obj["sampleRate"] as? Double) ?? sampleRate
    let channels = AVAudioChannelCount((obj["channels"] as? Int) ?? Int(channelCount))
    if rate >= 8000, (channels == 1 || channels == 2), (rate != sampleRate || channels != channelCount) {
      configureAudio(sampleRate: rate, channels: channels)
    }
  }

  private func playPCM16(_ data: Data) {
    guard let format, let playerNode else { return }
    let channels = Int(format.channelCount)
    let sampleCount = data.count / 2
    let frameCount = sampleCount / max(1, channels)
    guard frameCount > 0,
          let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frameCount)),
          let channelData = buffer.floatChannelData else { return }
    buffer.frameLength = AVAudioFrameCount(frameCount)
    data.withUnsafeBytes { raw in
      let samples = raw.bindMemory(to: Int16.self)
      for frame in 0..<frameCount {
        for ch in 0..<channels {
          let sample = Int16(littleEndian: samples[frame * channels + ch])
          channelData[ch][frame] = Float(sample) / 32768.0
        }
      }
    }
    playerNode.scheduleBuffer(buffer)
  }
}

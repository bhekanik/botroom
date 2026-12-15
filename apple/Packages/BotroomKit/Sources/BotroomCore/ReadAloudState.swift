import Foundation

public struct ReadAloudState: Equatable, Sendable {
  public enum Status: Equatable, Sendable { case idle, loading, playing, paused }

  public static let rates: [Double] = [0.75, 1, 1.25, 1.5, 1.75, 2]

  public private(set) var status = Status.idle
  public private(set) var messageId: String?
  public private(set) var title = ""
  public private(set) var chunk = 0
  public private(set) var chunks = 0
  public private(set) var rate = 1.0
  public private(set) var position = 0.0
  public private(set) var duration = 0.0
  public private(set) var preparing = false
  public private(set) var adapted = false
  public private(set) var resumedFrom: Double?
  public private(set) var error: String?

  public init() {}

  public enum Event: Equatable, Sendable {
    case stopped(clearError: Bool)
    case started(messageId: String, title: String)
    case preparing(Bool)
    case adapted(Bool)
    case prepared(chunks: Int, rate: Double)
    case fetching(chunk: Int)
    case playing(chunk: Int)
    case timeline(position: Double, duration: Double)
    case resumedFrom(Double?)
    case pauseToggled
    case paused
    case resumed
    case rate(Double)
    case notice(String?)
  }

  public var isActive: Bool { messageId != nil }
  public var loading: Bool { status == .loading }
  public var paused: Bool { status == .paused }
  public var nextRate: Double {
    let index = Self.rates.firstIndex { $0 >= rate - 0.001 } ?? -1
    return Self.rates[(index + 1) % Self.rates.count]
  }
  public var words: String {
    if let error { return error }
    if preparing { return "Preparing code and tables for listening…" }
    switch status {
    case .idle: return ""
    case .loading: return "Getting the voice…"
    case .paused: return duration > 0 ? "Paused · \(Self.formatClock(position))" : "Paused"
    case .playing:
      if let resumedFrom { return "Resumed at \(Self.formatClock(resumedFrom))" }
      return chunks > 1 ? "Reading · \(chunk + 1) of \(chunks)" : "Reading"
    }
  }

  public static func formatClock(_ seconds: Double) -> String {
    let safe = seconds.isFinite ? max(0, Int(seconds.rounded(.down))) : 0
    let hours = safe / 3600
    let mins = (safe % 3600) / 60
    let secs = safe % 60
    let padded = secs < 10 ? "0\(secs)" : "\(secs)"
    if hours > 0 {
      let paddedMins = mins < 10 ? "0\(mins)" : "\(mins)"
      return "\(hours):\(paddedMins):\(padded)"
    }
    return "\(mins):\(padded)"
  }

  @discardableResult
  public mutating func apply(_ event: Event) -> Bool {
    switch event {
    case .stopped(let clearError):
      messageId = nil; status = .idle; chunk = 0; chunks = 0; position = 0; duration = 0; preparing = false; adapted = false; resumedFrom = nil
      if clearError { error = nil }
    case .started(let id, let title):
      messageId = id; self.title = title; status = .loading; chunk = 0; chunks = 0; position = 0; duration = 0; preparing = false; adapted = false; resumedFrom = nil; error = nil
    case .preparing(let value):
      guard isActive else { return false }
      preparing = value
    case .adapted(let value):
      guard isActive else { return false }
      adapted = value
    case .prepared(let chunks, let rate):
      guard isActive else { return false }
      self.chunks = chunks; self.rate = rate; preparing = false
    case .fetching(let chunk):
      guard isActive else { return false }
      self.chunk = chunk
      if status != .paused { status = .loading }
    case .playing(let chunk):
      guard isActive else { return false }
      self.chunk = chunk
      if status != .paused { status = .playing }
    case .timeline(let position, let duration):
      guard isActive else { return false }
      self.position = max(0, position)
      self.duration = max(0, duration)
    case .resumedFrom(let value):
      guard isActive else { return false }
      self.resumedFrom = value
    case .pauseToggled:
      guard isActive else { return false }
      status = status == .paused ? .playing : .paused
    case .paused:
      guard isActive else { return false }
      status = .paused
    case .resumed:
      guard isActive else { return false }
      status = .playing
    case .rate(let rate):
      guard rate.isFinite, (0.5...2).contains(rate) else { return false }
      self.rate = rate
    case .notice(let text):
      error = text
    }
    return true
  }
}

public struct AutoRead: Equatable, Sendable {
  private var chatId: String?
  private var seen: Set<String> = []
  private var newest: String?

  public init() {}

  public mutating func next(_ messages: [TranscriptMessage], chatId: String) -> TranscriptMessage? {
    let replies = messages.filter { $0.speaker == .bot && $0.output == nil && $0.failure == nil && !$0.text.isEmpty }
    guard self.chatId == chatId else {
      self.chatId = chatId
      seen = Set(replies.map(\.id))
      newest = replies.last?.id
      return nil
    }
    let fresh: [TranscriptMessage]
    if let newest {
      fresh = replies.firstIndex { $0.id == newest }.map { Array(replies[($0 + 1)...]) } ?? []
    } else {
      fresh = replies
    }
    let found = fresh.last { !seen.contains($0.id) }
    seen.formUnion(replies.map(\.id))
    if let last = replies.last { newest = last.id }
    return found
  }

  public mutating func reset() { self = AutoRead() }
}

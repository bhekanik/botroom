import Foundation

public struct ServerSentEvent: Equatable, Sendable {
  public var id: String?
  public var event: String?
  public var data: String
  public init(id: String? = nil, event: String? = nil, data: String = "") {
    self.id = id
    self.event = event
    self.data = data
  }
}

public struct ServerSentEventParser: Sendable {
  private var id: String?
  private var event: String?
  private var data: [String] = []
  public private(set) var retryMilliseconds: Int?
  public private(set) var lastEventId: String?

  public init() {}

  public mutating func feed(_ line: String) -> ServerSentEvent? {
    if line.isEmpty {
      defer { id = nil; event = nil; data = [] }
      if let id { lastEventId = id }
      guard !data.isEmpty else { return nil }
      return ServerSentEvent(id: id ?? lastEventId, event: event, data: data.joined(separator: "\n"))
    }
    if line.hasPrefix(":") { return nil }
    let field: Substring
    var value: Substring
    if let colon = line.firstIndex(of: ":") {
      field = line[..<colon]
      value = line[line.index(after: colon)...]
      if value.hasPrefix(" ") { value = value.dropFirst() }
    } else {
      field = Substring(line)
      value = ""
    }
    switch field {
    case "id" where !value.contains("\0"): id = String(value)
    case "event": event = String(value)
    case "data": data.append(String(value))
    case "retry": if let ms = Int(value) { retryMilliseconds = ms }
    default: break
    }
    return nil
  }
}

public struct LineSplitter: Sendable {
  private var buffer: [UInt8] = []
  private var lastWasCR = false
  public init() {}

  public mutating func feed(_ byte: UInt8) -> String? {
    if byte == 0x0A {
      if lastWasCR { lastWasCR = false; return nil }
      return take()
    }
    lastWasCR = false
    if byte == 0x0D { lastWasCR = true; return take() }
    buffer.append(byte)
    return nil
  }

  private mutating func take() -> String {
    defer { buffer.removeAll(keepingCapacity: true) }
    return String(decoding: buffer, as: UTF8.self)
  }
}

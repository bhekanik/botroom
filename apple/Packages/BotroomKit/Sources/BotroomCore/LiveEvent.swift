import Foundation

public struct LiveEvent: Decodable, Equatable, Sendable {
  public let type: String
  public let epoch: String
  public let cursor: String
  public let resources: [String: StringOrNumber]
  public let data: EventData?

  public struct EventData: Decodable, Equatable, Sendable {
    public let activity: BotActivity?
  }

  public var botId: String? { resources["botId"]?.text }
  public var position: String { "\(epoch):\(cursor)" }
}

struct LivePosition: Equatable, Sendable {
  let epoch: String
  let cursor: UInt64

  init?(_ raw: String?) {
    guard let parts = raw?.split(separator: ":", omittingEmptySubsequences: false), parts.count == 2,
          !parts[0].isEmpty, (1...16).contains(parts[1].utf8.count),
          parts[1].utf8.allSatisfy({ (48...57).contains($0) }), let cursor = UInt64(parts[1]) else { return nil }
    epoch = String(parts[0])
    self.cursor = cursor
  }
}

public enum StringOrNumber: Decodable, Equatable, Sendable {
  case string(String), number(Double)
  public init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if let text = try? container.decode(String.self) { self = .string(text) } else { self = .number(try container.decode(Double.self)) }
  }
  public var text: String {
    switch self {
    case .string(let text): text
    case .number(let number): number.rounded() == number ? String(Int(number)) : String(number)
    }
  }
}

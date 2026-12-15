import Foundation

public enum SearchKind: Hashable, Sendable {
  case message, decision, result, work, artifact, memory, constraint, memoryChange
  case other(String)

  public init(_ raw: String) {
    self = Self.known.first { $0.rawValue == raw } ?? .other(raw)
  }

  public static let known: [SearchKind] = [.message, .decision, .result, .work, .artifact, .memory, .constraint, .memoryChange]

  public var rawValue: String {
    switch self {
    case .message: "message"
    case .decision: "decision"
    case .result: "result"
    case .work: "work_item"
    case .artifact: "artifact"
    case .memory: "knowledge"
    case .constraint: "constraint"
    case .memoryChange: "proposal"
    case .other(let raw): raw
    }
  }

  public var label: String {
    switch self {
    case .message: "Message"
    case .decision: "Decision"
    case .result: "Result"
    case .work: "Work"
    case .artifact: "Artifact"
    case .memory: "Memory"
    case .constraint: "Constraint"
    case .memoryChange: "Memory change"
    case .other(let raw):
      raw.replacingOccurrences(of: "_", with: " ").capitalized(with: Locale(identifier: "en"))
    }
  }

  public var panel: String? {
    switch self {
    case .work: "work"
    case .artifact: "library"
    case .memory, .constraint, .memoryChange: "memory"
    case .message, .decision, .result, .other: nil
    }
  }
}

public struct SearchResult: Identifiable, Hashable, Sendable {
  public let kind: SearchKind
  public let botId: String?
  public let botName: String?
  public let chatId: String?
  public let date: Date?
  public let snippet: String
  public let citation: String
  public let anchor: String?

  public var id: String { citation }

  public init(kind: SearchKind, botId: String?, botName: String?, chatId: String?, date: Date?, snippet: String,
              citation: String, anchor: String?) {
    self.kind = kind
    self.botId = botId
    self.botName = botName
    self.chatId = chatId
    self.date = date
    self.snippet = snippet
    self.citation = citation
    self.anchor = anchor
  }

  static func decode(_ body: Data) -> [SearchResult]? {
    struct Row: Decodable {
      let kind: String
      let botId: String?
      let botName: String?
      let chatId: String?
      let date: String
      let snippet: String
      let citation: String
      let anchor: String?
    }
    struct Envelope: Decodable {
      struct Body: Decodable { let results: [Row] }
      let data: Body
    }
    guard let rows = try? JSONDecoder().decode(Envelope.self, from: body).data.results else { return nil }
    var seen: Set<String> = []
    return rows.compactMap { row in
      guard seen.insert(row.citation).inserted else { return nil }
      return SearchResult(kind: SearchKind(row.kind), botId: row.botId, botName: row.botName, chatId: row.chatId,
                          date: BotActivity.parseISO(row.date),
                          snippet: row.snippet, citation: row.citation, anchor: row.anchor)
    }
  }
}

public enum SearchTarget: Equatable, Sendable {
  case conversation(botId: String, at: ConversationAnchor?)
  case panel(botId: String, String)
  case web(URL)
}

extension SearchResult {
  public func target(address: BotroomAddress, bots: Set<String>, chatIds: [String: String]) -> SearchTarget? {
    guard let botId else { return nil }
    if opensHere(bots: bots, chatIds: chatIds) {
      if let panel = kind.panel { return .panel(botId: botId, panel) }
      return .conversation(botId: botId, at: anchor.flatMap(ConversationAnchor.init(search:)))
    }
    return webURL(address: address, botId: botId).map(SearchTarget.web)
  }

  public func opensHere(bots: Set<String>, chatIds: [String: String]) -> Bool {
    guard let botId, bots.contains(botId) else { return false }
    if kind.panel != nil { return true }
    guard let chatId, chatIds[botId] == chatId else { return false }
    return kind == .message || kind == .decision || kind == .result
  }

  private func webURL(address: BotroomAddress, botId: String) -> URL? {
    var parts = URLComponents(url: address.origin, resolvingAgainstBaseURL: false)
    let allowed = CharacterSet.urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))
    let encoded = [botId, chatId].compactMap { $0?.addingPercentEncoding(withAllowedCharacters: allowed) }
    guard let bot = encoded.first else { return nil }
    parts?.percentEncodedPath = "/b/\(bot)" + (encoded.count > 1 ? "/c/\(encoded[1])" : "")
    if let panel = kind.panel {
      parts?.queryItems = [URLQueryItem(name: "panel", value: panel)]
    } else if let anchor {
      parts?.queryItems = [URLQueryItem(name: "at", value: anchor)]
    }
    return parts?.url
  }
}

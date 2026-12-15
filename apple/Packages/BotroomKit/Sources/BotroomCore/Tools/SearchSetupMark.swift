import Foundation

public struct SearchSetupMark: Codable, Hashable, Sendable {
  public static let slotPrefix = "search-setup-"
  static let tool = "web_search"

  public let id: String
  public let at: Date?
  public let resumable: Bool

  public init(id: String, at: Date?, resumable: Bool) {
    self.id = id
    self.at = at
    self.resumable = resumable
  }

  public var slotId: String { Self.slotPrefix + id }

  private struct Head: Decodable { let status: String?; let resumable: Bool? }

  static func noKey(_ result: TranscriptPage.Message) -> Bool? {
    guard result.role == "toolResult", result.isError != true,
          let line = result.textParts.joined(separator: "\n").split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).first,
          let head = try? JSONDecoder().decode(Head.self, from: Data(line.utf8)), head.status == "no_key" else { return nil }
    return head.resumable == true
  }

  static func all(in entries: [(run: String?, messages: [TranscriptPage.Message])]) -> [SearchSetupMark] {
    var named: [String: String] = [:]
    for (_, messages) in entries {
      for message in messages where message.role == "assistant" {
        guard case .parts(let parts) = message.content else { continue }
        for part in parts where part.type == "toolCall" { if let id = part.id { named[id] = part.name ?? "" } }
      }
    }
    var marks: [SearchSetupMark] = []
    for (run, messages) in entries {
      for message in messages {
        guard let id = message.toolCallId, named[id].map({ $0 == tool }) ?? true, let resumable = noKey(message) else { continue }
        marks = joined(marks, [SearchSetupMark(id: run ?? id, at: message.moment, resumable: resumable)])
      }
    }
    return marks
  }

  public static func joined(_ held: [SearchSetupMark], _ next: [SearchSetupMark]) -> [SearchSetupMark] {
    var order: [String] = []
    var found: [String: SearchSetupMark] = [:]
    for mark in held + next {
      guard let known = found[mark.id] else {
        order.append(mark.id)
        found[mark.id] = mark
        continue
      }
      let at = [known.at, mark.at].compactMap { $0 }.min()
      found[mark.id] = SearchSetupMark(id: mark.id, at: at, resumable: known.resumable || mark.resumable)
    }
    return order.compactMap { found[$0] }
  }

  public static func slots(_ marks: [SearchSetupMark], notBefore: Date?) -> [CardSlot] {
    marks.compactMap { mark in
      if let notBefore, let at = mark.at, at < notBefore { return nil }
      return CardSlot(id: mark.slotId, at: mark.at)
    }
  }

  public static func mark(slot: String, in marks: [SearchSetupMark]) -> SearchSetupMark? {
    guard slot.hasPrefix(slotPrefix) else { return nil }
    return marks.first { $0.slotId == slot }
  }
}

public enum SearchSetupCard: Equatable, Sendable {
  case loading
  case failed
  case ready(String)
  case needed(intro: String, resumes: String?)

  public static func state(_ settings: WebSearchSettings?, failed: Bool, resumable: Bool) -> SearchSetupCard {
    guard let settings else { return failed ? .failed : .loading }
    if settings.connected && settings.readable != false {
      return .ready(resumable
        ? "Web search is set up. Botroom resumes this request if it is still eligible."
        : "Web search is set up. This request does not resume automatically. Ask again to search.")
    }
    let price = settings.price.prefix(1).lowercased() + settings.price.dropFirst()
    return .needed(intro: "Your account has no search provider yet. \(settings.label) is the default: \(price)",
                   resumes: resumable ? "After you add the key, Botroom resumes this request once if it is still eligible. You do not need to ask again." : nil)
  }
}

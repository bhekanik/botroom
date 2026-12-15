import Foundation

public struct MemorySnapshot: Equatable, Sendable {
  public let chatId: String?
  public let notes: [MemoryNote]
  public let reading: ReadingRecord?
  public let window: ReadingRecord.ContextWindow?
  public let zone: TimeZone
  let reviews: [Review]

  struct Review: Equatable, Sendable { let noteId: String; let revision: Int }

  static let empty = MemorySnapshot(chatId: nil, notes: [], reading: nil, window: nil, zone: .current, reviews: [])

  static func decode(_ body: Data, chatId: String) -> MemorySnapshot? {
    struct Wire: Decodable { struct Body: Decodable { let knowledge: [MemoryNote] }; let data: Body }
    guard let notes = (try? JSONDecoder().decode(Wire.self, from: body))?.data.knowledge,
          let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any], let data = root["data"] as? [String: Any] else { return nil }
    let technical = (data["context"] as? [String: Any])?["technical"] as? [String: Any]
    let window = technical.flatMap { row in
      JSON.count(row["contextWindow"]).flatMap { size in
        JSON.count(row["compactAt"]).map { ReadingRecord.ContextWindow(contextWindow: size, lastInputTokens: JSON.count(row["lastInputTokens"]), compactAt: $0) }
      }
    }
    let zone = JSON.string((data["settings"] as? [String: Any])?["timezone"]).flatMap(TimeZone.init(identifier:)) ?? .current
    let reviews = JSON.objects(data["policyCards"]).compactMap { card -> Review? in
      guard card["status"] as? String == "pending", let payload = card["payload"] as? [String: Any], payload["kind"] as? String == "knowledge",
            let id = JSON.string(payload["id"]), let revision = JSON.count(payload["expectedRevision"]) else { return nil }
      return Review(noteId: id, revision: revision)
    }
    return MemorySnapshot(chatId: chatId, notes: notes, reading: ReadingRecord.recorded(in: data["compactions"]), window: window, zone: zone, reviews: reviews)
  }
}

struct MemoryNotesWire: Decodable {
  struct Body: Decodable { let notes: [MemoryNote] }
  let data: Body
  static func decode(_ body: Data) -> [MemoryNote]? { (try? JSONDecoder().decode(Self.self, from: body))?.data.notes }
}

struct MemoryNoteWire: Decodable {
  let data: MemoryNote
  static func decode(_ body: Data) -> MemoryNote? { (try? JSONDecoder().decode(Self.self, from: body))?.data }
}

struct MemoryExport: Decodable {
  struct Bundle: Codable, Sendable { let version: Int; let notes: [String] }
  let data: Bundle
  static func decode(_ body: Data) -> Bundle? { (try? JSONDecoder().decode(Self.self, from: body))?.data }
}

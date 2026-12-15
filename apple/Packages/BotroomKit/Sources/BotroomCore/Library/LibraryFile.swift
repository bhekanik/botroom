import Foundation

public struct LibraryFile: Equatable, Identifiable, Sendable {
  public enum Kind: Equatable, Sendable { case saved, job, link }
  public let id: String
  public let name: String
  public let bytes: Int
  public let created: Date?
  public let chatId: String
  public let kind: Kind
  public let mine: Bool
  public let request: Int?
  public let onlyYou: Bool
  public let url: URL?
  public let source: String?

  public var requestSize: Int { request ?? 0 }
  public var canRemove: Bool { mine }
  public var canDeleteRequest: Bool { mine && requestSize > 0 }

  public func line(place: String?) -> String {
    "\(url != nil ? source.flatMap { $0.isEmpty ? nil : $0 } ?? "Link" : Self.size(bytes))\(place.map { " · \($0)" } ?? "")\(onlyYou ? " · Only you" : "")"
  }

  public func removeWords(botName: String) -> String {
    if url != nil {
      return "This removes the link to \(name) from \(botName)’s Library, and \(botName) won’t add it back on its own. The file itself stays where it is, in \(source.flatMap { $0.isEmpty ? nil : $0 } ?? "its own place")."
    }
    if kind == .job {
      return "This hides \(name) from \(botName)’s Library for you. Nothing is deleted: the file stays with the computer job that made it, and anyone else who can see the chat still sees it here."
    }
    return "This deletes this saved copy of \(name) from \(botName)’s Library for good. The chat it came from, its messages and everything else \(botName) has stay as they are."
  }

  public var deleteRequestTitle: String { "Delete \(requestSize == 1 ? "the item" : "all \(requestSize) items") this request made?" }

  public func deleteRequestWords(botName: String) -> String {
    let others = requestSize - 1
    let what = requestSize == 1 ? name : "\(name) and the other \(others) \(others == 1 ? "item" : "items") the same request made"
    let them = requestSize == 1 ? "it" : "them"
    return "This moves \(what) to the trash in your Google Drive or deletes \(them) from your calendar, and takes \(them) out of \(botName)’s Library. A file can be restored from the trash in Drive."
  }

  public static func size(_ bytes: Int) -> String {
    if bytes < 1024 { return "\(bytes) B" }
    if bytes < 1024 * 1024 { return "\(Int((Double(bytes) / 1024).rounded())) KB" }
    return String(format: "%.1f MB", locale: Locale(identifier: "en"), Double(bytes) / (1024 * 1024))
  }

  public static func age(_ date: Date?, now: Date = .now) -> String {
    guard let date else { return "" }
    let seconds = max(0, Int(now.timeIntervalSince(date).rounded()))
    if seconds < 60 { return "now" }
    if seconds < 3600 { return "\(seconds / 60)m" }
    return seconds < 86_400 ? "\(seconds / 3600)h" : "\(seconds / 86_400)d"
  }

  public static func grouped(_ items: [LibraryFile], zone: TimeZone, now: Date = .now) -> [(label: String, items: [LibraryFile])] {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    var today: [LibraryFile] = [], week: [LibraryFile] = [], earlier: [LibraryFile] = []
    for item in items.sorted(by: { ($0.created ?? .distantPast) > ($1.created ?? .distantPast) }) {
      let created = item.created ?? .distantPast
      if calendar.isDate(created, inSameDayAs: now) { today.append(item) }
      else if now.timeIntervalSince(created) < 7 * 86_400 { week.append(item) }
      else { earlier.append(item) }
    }
    return [("Today", today), ("This week", week), ("Earlier", earlier)].filter { !$0.1.isEmpty }
  }

  static func decode(_ body: Data) -> [LibraryFile]? {
    guard let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any], let data = root["data"] as? [String: Any],
          data["artifacts"] is [Any] else { return nil }
    return JSON.objects(data["artifacts"]).compactMap { row in
      guard let id = JSON.string(row["id"]), let name = row["name"] as? String, let chatId = JSON.string(row["chatId"]), let kind = row["kind"] as? String else { return nil }
      let link = kind == "link"
      let url = link ? (row["url"] as? String).flatMap(TranscriptOutput.webLink) : nil
      guard !link || url != nil else { return nil }
      return LibraryFile(id: id, name: name, bytes: JSON.count(row["bytes"]) ?? 0, created: JSON.date(row["created"]), chatId: chatId,
                         kind: link ? .link : kind == "job" ? .job : .saved, mine: row["mine"] as? Bool ?? false, request: JSON.count(row["request"]),
                         onlyYou: row["inputEntryId"] != nil && !(row["inputEntryId"] is NSNull), url: url, source: row["source"] as? String)
    }
  }
}

struct LibraryDeletion: Decodable, Equatable, Sendable {
  let deleted: Int
  let failed: Int
  var words: String {
    let base = "\(deleted) \(deleted == 1 ? "item" : "items") deleted."
    return failed > 0 ? "\(base) \(failed) failed." : base
  }
  static func decode(_ body: Data) -> LibraryDeletion? {
    struct Wire: Decodable { let data: LibraryDeletion }
    return (try? JSONDecoder().decode(Wire.self, from: body))?.data
  }
}

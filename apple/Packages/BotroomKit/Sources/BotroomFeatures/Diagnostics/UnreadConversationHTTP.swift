#if DEBUG
import BotroomCore
import Foundation

actor UnreadConversationHTTP: HTTPClient {
  private let log: URL?
  private var read: Set<Int> = []
  private var batches: [[Int]] = []
  private var reads = 0
  private var jumps = 0
  private var messagePosts = 0
  private let releaseFile: URL?
  private let total = 500
  init(log: URL?, releaseFile: URL? = nil) { self.log = log; self.releaseFile = releaseFile }

  func receiptIDs() -> Set<Int> { read }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    guard let url = request.url else { throw .unreachable }
    if request.httpMethod == "POST", url.path.hasSuffix("/messages") { messagePosts += 1 }
    let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    func value(_ name: String) -> String? { query.first { $0.name == name }?.value }
    let all = Array(stride(from: 1, to: total, by: 2))
    let unread = all.filter { !read.contains($0) }
    let data: [String: Any]
    switch url.path {
    case "/api/v1/state":
      data = ["bots": [["id": "scroll-fixture", "name": "ButlerBot", "face": ["v": 1, "body": "blob", "color": "teal", "eyes": "pill", "eyeScale": 1]]],
              "chats": [["id": "scroll", "botId": "scroll-fixture", "archived": false]],
              "attention": ["context": "unread-fixture", "count": unread.count]]
    case "/api/v1/attention":
      reads += 1
      var listed = Set(unread.suffix(50))
      if let first = unread.first { listed.insert(first) }
      if let first = value("window").flatMap(Int.init), let inside = unread.first(where: { $0 >= first }) { listed.insert(inside) }
      data = ["context": "unread-fixture", "chats": [["chatId": "scroll", "botId": "scroll-fixture", "unread": unread.count,
                "replies": unread.count, "failures": 0, "pending": 0, "actionable": 0]],
              "items": [], "unread": listed.sorted().map(event), "received": all.suffix(50).map(event)]
    case "/api/v1/chats/scroll/message-interactions/read":
      guard let body = request.httpBody, let input = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
            let targets = input["targets"] as? [[String: Any]] else { throw .unreachable }
      data = ["messages": targets.map { ["target": $0, "revision": 0, "reactions": []] }]
    case "/api/v1/attention/receipts":
      guard request.httpMethod == "POST", let body = request.httpBody,
            let input = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
            input["chatId"] as? String == "scroll", input["context"] as? String == "unread-fixture",
            let ids = input["eventIds"] as? [Int], !ids.isEmpty, ids.count <= 100, ids.allSatisfy({ all.contains($0) }) else {
        throw .unreachable
      }
      batches.append(ids)
      read.formUnion(ids)
      data = ["saved": true]
    case "/api/v1/attention/read-through":
      guard releaseFile == nil else {
        return HTTPResult(status: 503, headers: [:], body: Data(#"{"error":{"code":"unavailable","message":"This fixture reads only what the view shows."}}"#.utf8))
      }
      guard request.httpMethod == "POST", let body = request.httpBody,
            let input = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
            input["chatId"] as? String == "scroll", input["context"] as? String == "unread-fixture",
            let through = input["through"] as? Int else { throw .unreachable }
      let marked = unread.filter { $0 <= through }
      read.formUnion(marked)
      data = ["saved": true, "marked": marked.count]
    case "/api/v1/chats/scroll/transcript":
      if value("entry") != nil {
        if let releaseFile {
          while !FileManager.default.fileExists(atPath: releaseFile.path) {
            do { try await Task.sleep(for: .milliseconds(50)) } catch { throw .unreachable }
          }
        }
        jumps += 1
      }
      let limit = min(200, max(1, value("limit").flatMap(Int.init) ?? 100))
      let start: Int
      let end: Int
      if let before = value("before").flatMap(Int.init) { end = max(0, min(total, before)); start = max(0, end - limit) }
      else if let after = value("after").flatMap(Int.init) { start = min(total, max(0, after + 1)); end = min(total, start + limit) }
      else if let entry = value("entry").flatMap(Int.init) { start = max(0, entry - limit / 2); end = min(total, start + limit) }
      else { end = total; start = max(0, end - limit) }
      let entries: [[String: Any]] = (start..<end).map { id in
        let bot = !id.isMultiple(of: 2)
        let words = bot
          ? "Reply \(id). The quieter option leaves time for a walk. Breakfast is included, and the train takes about 45 minutes."
          : "Message \(id). Compare the options and keep the travel time in mind."
        return ["id": id, "model": [["role": bot ? "assistant" : "user", "content": words,
                                     "timestamp": 1_794_650_400_000 + id * 60_000,
                                     "messageTarget": ["entryId": String(id), "messageIndex": 0]]]]
      }
      data = ["entries": entries, "window": ["start": start, "total": total, "firstId": entries.first?["id"] ?? NSNull(),
               "lastId": entries.last?["id"] ?? NSNull(), "hasEarlier": start > 0, "hasLater": end < total],
              "receipts": (start..<end).filter { !$0.isMultiple(of: 2) }.map { ["id": $0, "messageKey": "[\($0),0]"] }]
    default:
      writeProof()
      return HTTPResult(status: 404, headers: [:], body: Data(#"{"error":{"code":"not_found","message":"This fixture has no such action."}}"#.utf8))
    }
    writeProof()
    guard let body = try? JSONSerialization.data(withJSONObject: ["data": data, "meta": ["requestId": "unread-fixture", "contractVersion": "1"]]) else { throw .unreachable }
    return HTTPResult(status: 200, headers: [:], body: body)
  }

  private func writeProof() {
    guard let log else { return }
    let record: [String: Any] = ["synthetic": true, "total": total, "attentionReads": reads, "jumps": jumps, "receiptBatches": batches,
                                "read": read.sorted(), "messagePosts": messagePosts]
    try? JSONSerialization.data(withJSONObject: record, options: [.prettyPrinted, .sortedKeys]).write(to: log, options: .atomic)
  }

  private func event(_ id: Int) -> [String: Any] {
    ["eventId": id, "chatId": "scroll", "messageKey": "[\(id),0]", "kind": "reply", "at": NSNull()]
  }
}
#endif

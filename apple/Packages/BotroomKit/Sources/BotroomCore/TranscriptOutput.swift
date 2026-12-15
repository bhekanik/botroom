import Foundation

public struct TranscriptOutput: Codable, Hashable, Sendable {
  public enum Kind: String, Codable, Sendable { case page, html, file }
  public let kind: Kind
  public let title: String
  public let callId: String
  public let link: URL?
  public var artifactId: String? = nil
  public var pageId: String? = nil
  public var scriptless: Bool? = nil

  public var page: String? {
    if let pageId { return pageId }
    guard let link, let parts = URLComponents(url: link, resolvingAgainstBaseURL: false) else { return nil }
    let held = parts.path.firstMatch(of: /^\/p\/([a-f0-9]{32})(?:\/|$)/).map { String($0.1) } ?? parts.host?.split(separator: ".").first.map(String.init)
    return held.flatMap { BotOutputs.isPage($0) ? $0 : nil }
  }

  static func accepted(call: TranscriptPage.Message.Content.Part, result: TranscriptPage.Message) -> TranscriptOutput? {
    guard let id = call.id, !id.isEmpty, result.role == "toolResult", result.isError != true,
          result.toolCallId == id else { return nil }
    for text in result.textParts {
      guard let data = text.data(using: .utf8), let record = try? JSONDecoder().decode(Record.self, from: data) else { continue }
      switch call.name {
      case "save_to_library":
        guard let file = record.deliveredArtifactId, UUID(uuidString: file) != nil else { continue }
        return Self(kind: .file, title: "Library file", callId: id, link: nil, artifactId: file)
      case "show_html":
        guard record.shown == true, let title = record.title?.trimmingCharacters(in: .whitespacesAndNewlines),
              !title.isEmpty, title.count <= 120 else { continue }
        return Self(kind: .html, title: title, callId: id, link: nil, scriptless: result.scriptless == true ? true : nil)
      case "publish_page":
        guard record.status == "published", let pageId = record.id, pageId.count == 32,
              pageId.allSatisfy({ "0123456789abcdef".contains($0) }),
              let link = record.link.flatMap(webLink) else { continue }
        let title = record.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return Self(kind: .page, title: title.isEmpty ? "Page" : String(title.prefix(120)), callId: id, link: link, pageId: pageId)
      default: return nil
      }
    }
    return nil
  }

  private struct Record: Decodable {
    let deliveredArtifactId: String?
    let shown: Bool?
    let status: String?
    let id: String?
    let title: String?
    let link: String?
  }

  static func webLink(_ raw: String) -> URL? {
    guard raw.utf8.count <= 2048, let parts = URLComponents(string: raw),
          ["https", "http"].contains(parts.scheme?.lowercased() ?? ""),
          let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil else { return nil }
    return parts.url
  }
}

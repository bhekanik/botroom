import Foundation

public struct CardSource: Equatable, Sendable {
  public let title: String
  public let html: String
  public let scripts: Bool

  static let maxBytes = 200 * 1024
  private static let policy = "default-src 'none'; style-src 'unsafe-inline'; script-src %@; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'"

  public var document: String {
    let policy = Self.policy.replacingOccurrences(of: "%@", with: scripts ? "'unsafe-inline'" : "'none'")
    return "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"\(policy)\">\n\(html)"
  }

  public var fileName: String {
    let words = title.replacing(/[^\p{L}\p{N} _\-]+/, with: " ").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    let stem = ReplyText.prefix(words, 60)
    return "\(stem.utf16.count >= 2 ? stem : "card").html"
  }

  static func decode(_ body: Data, callId: String) -> CardSource? {
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any] else { return nil }
    let messages = JSON.objects(data["entries"]).flatMap { JSON.objects($0["model"]) }
    let call = messages.lazy.filter { $0["role"] as? String == "assistant" }.flatMap { JSON.objects($0["content"]) }
      .first { $0["type"] as? String == "toolCall" && $0["id"] as? String == callId && $0["name"] as? String == "show_html" }
    guard let arguments = call?["arguments"] as? [String: Any], let html = JSON.string(arguments["html"]), html.utf8.count <= maxBytes,
          let title = (arguments["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty else { return nil }
    let result = messages.first { $0["role"] as? String == "toolResult" && $0["toolCallId"] as? String == callId }
    return CardSource(title: title, html: html, scripts: result?["scriptless"] as? Bool != true)
  }
}

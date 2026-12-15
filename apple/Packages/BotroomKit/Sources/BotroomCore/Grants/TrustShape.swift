import Foundation

enum TrustShape {
  static func only(_ row: [String: Any], _ keys: [String]) -> Bool { Set(row.keys).isSubset(of: keys) }

  static func texts(_ value: Any?, where valid: (String) -> Bool) -> [String]? {
    guard let value else { return [] }
    guard let list = value as? [Any] else { return nil }
    let texts = list.compactMap { $0 as? String }
    guard texts.count == list.count, Set(texts).count == texts.count, texts.allSatisfy(valid) else { return nil }
    return texts
  }

  static func isPlain(_ text: String) -> Bool { !text.isEmpty && text.unicodeScalars.allSatisfy { (0x21...0x7e).contains($0.value) } }

  static func isHost(_ text: String) -> Bool {
    isPlain(text) && text.range(of: #"^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$"#, options: .regularExpression) != nil
  }

  static func isRecipient(_ text: String) -> Bool {
    isPlain(text) && text.count <= 320 && !text.contains("*") && text.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#, options: .regularExpression) != nil
  }

  static func isShown(_ text: String) -> Bool {
    !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && text.unicodeScalars.allSatisfy { ![.control, .format, .lineSeparator, .paragraphSeparator].contains($0.properties.generalCategory) }
  }
}

extension TrustShape {
  static func rows(_ list: [Any]) -> [[String: Any]]? {
    let rows = list.compactMap { $0 as? [String: Any] }
    return rows.count == list.count ? rows : nil
  }
}

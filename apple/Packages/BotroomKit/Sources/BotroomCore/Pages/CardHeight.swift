import Foundation

public enum CardHeight {
  public static let minimum: Double = 48
  public static let inlineMaximum: Double = 2000

  public static func clamp(_ height: Double) -> Double {
    min(max(height.isFinite ? height.rounded(.up) : 160, minimum), inlineMaximum)
  }

  public static func estimate(_ html: String) -> Double {
    let stripped = html
      .replacing(/(?is)<style\b[^>]*>.*?<\/style>/, with: " ")
      .replacing(/(?is)<script\b[^>]*>.*?<\/script>/, with: " ")
    let body = stripped.firstMatch(of: /(?is)<body\b[^>]*>(.*)$/).map { String($0.1) } ?? stripped
    let svg = svgHeight(body)
    let canvas = Double(count(body, /(?i)<canvas\b/)) * 260
    let rows = Double(count(body, /(?i)<tr\b/))
    let items = Double(count(body, /(?i)<li\b/))
    let headings = Double(count(body, /(?i)<h[1-4]\b/))
    let paragraphs = Double(count(body, /(?i)<p\b/))
    let panels = Double(count(body, /(?i)\bbr-(?:panel|stat|callout|timeline-item)\b/))
    let bars = Double(count(body, /(?i)\bbr-bar\b/))
    let details = Double(count(body, /(?i)<details\b/))
    let text = body.replacing(/<[^>]+>/, with: " ").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces)
    let lines = (Double(text.count) / 80).rounded(.up)
    let structural = 40 + svg + canvas + rows * 38 + items * 26 + headings * 34 + paragraphs * 28 + (panels / 2).rounded(.up) * 76 + bars * 32 + details * 44
    return min(max(max(structural, 48 + lines * 22), 160), 640)
  }

  private static func count(_ html: String, _ pattern: some RegexComponent) -> Int { html.matches(of: pattern).count }

  private static func svgHeight(_ html: String) -> Double {
    var total: Double = 0
    for match in html.matches(of: /(?i)<svg\b([^>]*)>/) {
      let attributes = String(match.1)
      if let height = attributes.firstMatch(of: /(?i)\bheight\s*=\s*["']?(\d+(?:\.\d+)?)(?:px)?["']?/), let value = Double(height.1) {
        total += min(value, 480)
        continue
      }
      if let box = attributes.firstMatch(of: /(?i)\bviewBox\s*=\s*["']?\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']?/),
         let width = Double(box.1), let height = Double(box.2), width > 0, height > 0 {
        total += min((height / width * min(width, 600)).rounded(.up), 480)
        continue
      }
      total += 220
    }
    return total
  }
}

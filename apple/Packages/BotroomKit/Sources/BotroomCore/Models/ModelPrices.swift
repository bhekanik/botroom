import Foundation

public enum ModelPrice: Equatable, Sendable {
  case included, unknown
  case paid(input: String, output: String, cacheRead: String?)

  init(payPerUse: Bool, input: Double?, output: Double?, cacheRead: Double?) {
    guard payPerUse else { self = .included; return }
    guard let input = Self.rate(input), let output = Self.rate(output) else { self = .unknown; return }
    self = .paid(input: input, output: output, cacheRead: Self.rate(cacheRead))
  }

  static func rate(_ value: Double?) -> String? {
    guard let value, value.isFinite, value >= 0 else { return nil }
    if value == 0 { return "Free" }
    if value >= 1000 { return "$" + fixed(value, 0) }
    if value >= 1 { return "$" + fixed(value, 2) }
    let digits = min(8, 2 - Int(floor(log10(value))))
    var text = fixed(value, digits)
    if Double(text) == 0 { return "<$0.00000001" }
    while text.hasSuffix("0"), let dot = text.firstIndex(of: "."), text.distance(from: dot, to: text.endIndex) - 1 > 2 { text.removeLast() }
    return "$" + text
  }

  private static func fixed(_ value: Double, _ digits: Int) -> String {
    value.formatted(.number.precision(.fractionLength(digits)).rounded(rule: .toNearestOrAwayFromZero).locale(Locale(identifier: "en_US")))
  }
}

enum ModelMeasure {
  static func context(_ tokens: Double?) -> String? {
    guard let tokens, tokens.isFinite, tokens > 0, tokens < 1e15 else { return nil }
    if tokens >= 1_000_000 {
      return (tokens / 1_000_000).formatted(.number.precision(.fractionLength(0...1)).locale(Locale(identifier: "en_US"))) + "M context"
    }
    let whole = Int(tokens.rounded())
    if tokens >= 1024, Double(whole) == tokens, whole & (whole - 1) == 0 { return "\(whole / 1024)k context" }
    if tokens >= 1000 { return "\(Int((tokens / 1000).rounded()))k context" }
    return "\(whole) tokens context"
  }

  static func evidence(intelligence: Double?, speed: Double?) -> String? {
    let parts = [intelligence.map { "Intelligence \(Int($0.rounded()))" }, speed.map { "\(Int($0.rounded())) tok/s" }].compactMap { $0 }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}

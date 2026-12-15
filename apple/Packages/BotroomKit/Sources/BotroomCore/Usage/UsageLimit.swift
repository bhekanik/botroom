import Foundation

public enum UsageLimit {
  public static let overall = "overall"

  public static func label(_ source: String) -> String {
    switch source {
    case "openrouter": "OpenRouter"
    case "cloud_computer": "Cloud computers"
    case "speech": "Voice"
    case "web_search": "Web search"
    case overall: "All paid services"
    default: "Other service"
    }
  }

  public static func fieldLabel(_ source: String) -> String {
    let name = source == overall ? "Overall" : known(source) ? label(source) : "Service"
    return "\(name) monthly limit in US dollars"
  }

  public static func help(_ budget: UsageReport.Budget) -> String {
    let spent = UsageWords.money(budget.spentMicros)
    guard let cap = budget.capMicros else { return "\(spent) this month · no limit" }
    let of = "\(spent) of \(UsageWords.money(cap))"
    guard budget.state == .reached else { return "\(of) this month" }
    return "\(of). New \(stops(budget.source)) stop until next month or a higher limit."
  }

  public static func removeTitle(_ source: String) -> String {
    let name = switch source {
    case "openrouter": "OpenRouter"
    case "cloud_computer": "cloud computers"
    case "speech": "Voice"
    case "web_search": "web search"
    case overall: "overall"
    default: "service"
    }
    return "Remove the \(name) monthly limit?"
  }

  public static func removeMessage(_ source: String, capMicros: Double) -> String {
    let what = switch source {
    case "cloud_computer": "New cloud computers"
    case "speech": "Dictation and premium voices"
    case "web_search": "Web searches"
    case overall: "Paid work across all services"
    default: "Paid work"
    }
    return "\(what) won’t stop at \(UsageWords.money(capMicros)) any more."
  }

  public static func amount(_ micros: Double?) -> String {
    micros.map { String(format: "%.2f", locale: Locale(identifier: "en_US_POSIX"), $0 / 1_000_000) } ?? ""
  }

  public enum Amount: Equatable, Sendable { case usd(Double), problem(String) }

  public static func parse(_ text: String) -> Amount {
    var trimmed = Substring(text.trimmingCharacters(in: .whitespacesAndNewlines))
    if trimmed.hasPrefix("$") { trimmed = trimmed.dropFirst() }
    guard trimmed.wholeMatch(of: /[0-9]+(\.[0-9]{1,2})?/) != nil, let usd = Double(trimmed) else {
      return .problem("Enter an amount in dollars, like 20 or 12.50.")
    }
    if usd < 0.01 { return .problem("Set at least $0.01, or remove the limit.") }
    if usd > 100_000 { return .problem("Set at most $100,000.") }
    return .usd(usd)
  }

  public enum FixedCost: Equatable, Sendable { case cost(name: String, usd: Double), problem(String) }

  public static func parseFixed(name: String, amount: String) -> FixedCost {
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if name.isEmpty { return .problem("Name the cost, like “Server”.") }
    switch parse(amount) {
    case .usd(let usd): return .cost(name: name, usd: usd)
    case .problem(let problem): return .problem(problem.replacingOccurrences(of: "remove the limit", with: "leave it out"))
    }
  }

  private static func known(_ source: String) -> Bool { label(source) != "Other service" }

  private static func stops(_ source: String) -> String {
    switch source {
    case "openrouter": "paid runs"
    case "cloud_computer": "cloud computers"
    case "speech": "dictation and premium voices (the browser voice is free and keeps working)"
    case "web_search": "web searches (bots answer from what they already know)"
    case overall: "paid runs, voice, web searches and cloud computers"
    default: "paid work"
    }
  }
}

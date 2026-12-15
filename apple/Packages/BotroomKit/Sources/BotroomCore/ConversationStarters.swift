import Foundation

public struct ConversationStarter: Hashable, Sendable, Identifiable {
  public let id: String
  public let label: String
  public let prompt: String

  public init(id: String, label: String, prompt: String) { self.id = id; self.label = label; self.prompt = prompt }

  public static let generic: [Self] = [
    Self(id: "job", label: "Give it a job", prompt: "Your job is to "),
    Self(id: "teammate", label: "Create a teammate", prompt: "Create a specialist bot to help you with "),
    Self(id: "computer", label: "Use the computer", prompt: "Use the shared computer to "),
  ]

  public struct Work: Sendable {
    public let id: String
    public let title: String
    public let status: String
    public let priority: Int
    public init(id: String, title: String, status: String, priority: Int) {
      self.id = id; self.title = title; self.status = status; self.priority = priority
    }
  }

  public static func choices(instructions: String?, work: [Work]) -> [Self] {
    var result: [Self] = []
    let trimmed = (instructions ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let sentence = trimmed.range(of: #"(?s)^.*?[.!?](?=\s|$)"#, options: .regularExpression)
      .map { String(trimmed[$0]) } ?? trimmed
    let job = sentence.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    if !job.isEmpty {
      let label = ".!?".contains(job.last ?? " ") ? String(job.dropLast()) : job
      result.append(Self(id: "responsibility", label: shorten("Start: " + label), prompt: "Start on your job: " + job))
    }
    let active = work.enumerated().filter {
      ["open", "waiting", "blocked"].contains($0.element.status)
        && !$0.element.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }.sorted {
      $0.element.priority == $1.element.priority ? $0.offset < $1.offset : $0.element.priority > $1.element.priority
    }
    for item in active {
      guard result.count < 3 else { break }
      let title = item.element.title.trimmingCharacters(in: .whitespacesAndNewlines)
      result.append(Self(id: "work:" + item.element.id, label: shorten("Continue: " + title), prompt: "Let’s continue: " + title))
    }
    for fallback in generic where result.count < 3 { result.append(fallback) }
    return result
  }

  private static func shorten(_ text: String) -> String {
    text.count <= 44 ? text : String(text.prefix(43)).trimmingCharacters(in: .whitespacesAndNewlines) + "…"
  }
}

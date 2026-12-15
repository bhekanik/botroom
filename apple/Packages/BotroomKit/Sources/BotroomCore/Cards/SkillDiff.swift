import Foundation

public struct SkillDiff: Equatable, Sendable {
  public enum Change: String, Sendable { case added = "Added", removed = "Removed", unchanged = "Unchanged" }

  public struct Line: Equatable, Sendable {
    public let change: Change
    public let text: String
  }

  public struct Section: Equatable, Sendable, Identifiable {
    public let label: String
    public let lines: [Line]
    public var id: String { label }
  }

  public struct File: Equatable, Sendable, Identifiable {
    public let path: String
    public let what: String
    public var id: String { path }
  }

  public static let comparedLines = 2000

  public let sections: [Section]
  public let files: [File]
  public var isEmpty: Bool { sections.isEmpty && files.isEmpty }

  public init(before: SkillVersion, after: SkillEdit) {
    let texts = [("Name, before and after", before.name, after.name), ("When to use it, before and after", before.description, after.description),
                 ("Instructions, before and after", before.body, after.body)]
    sections = texts.filter { $0.1 != $0.2 }.map { Section(label: $0.0, lines: Self.lines(before: $0.1, after: $0.2)) }
    let was = Dictionary(before.files.map { ($0.path, $0.text) }, uniquingKeysWith: { _, last in last })
    let now = Set(after.files.map(\.path))
    files = after.files.filter { was[$0.path] == nil }.map { File(path: $0.path, what: "Added") }
      + after.files.filter { file in was[file.path].map { $0 != file.text } ?? false }.map { File(path: $0.path, what: "Changed") }
      + before.files.filter { !now.contains($0.path) }.map { File(path: $0.path, what: "Removed") }
  }

  public static func lines(before: String, after: String) -> [Line] {
    let old = split(before), new = split(after)
    let start = zip(old, new).prefix { $0 == $1 }.count
    let end = zip(old[start...].reversed(), new[start...].reversed()).prefix { $0 == $1 }.count
    let oldMiddle = Array(old[start..<(old.count - end)]), newMiddle = Array(new[start..<(new.count - end)])
    guard oldMiddle.count + newMiddle.count <= comparedLines else {
      return old[..<start].map { Line(change: .unchanged, text: $0) } + oldMiddle.map { Line(change: .removed, text: $0) }
        + newMiddle.map { Line(change: .added, text: $0) } + old[(old.count - end)...].map { Line(change: .unchanged, text: $0) }
    }
    let difference = newMiddle.difference(from: oldMiddle)
    var removed: Set<Int> = [], added: Set<Int> = []
    for change in difference {
      switch change {
      case .remove(let offset, _, _): removed.insert(offset)
      case .insert(let offset, _, _): added.insert(offset)
      }
    }
    var out = old[..<start].map { Line(change: .unchanged, text: $0) }
    var from = 0, to = 0
    while from < oldMiddle.count || to < newMiddle.count {
      if removed.contains(from) {
        out.append(Line(change: .removed, text: oldMiddle[from]))
        from += 1
      } else if added.contains(to) {
        out.append(Line(change: .added, text: newMiddle[to]))
        to += 1
      } else {
        out.append(Line(change: .unchanged, text: oldMiddle[from]))
        from += 1
        to += 1
      }
    }
    return out + old[(old.count - end)...].map { Line(change: .unchanged, text: $0) }
  }

  private static func split(_ text: String) -> [String] {
    var lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    if lines.last?.isEmpty == true { lines.removeLast() }
    return lines
  }
}

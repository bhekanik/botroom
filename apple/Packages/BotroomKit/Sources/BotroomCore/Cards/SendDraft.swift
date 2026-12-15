import Foundation

public struct SendDraft: Equatable, Sendable {
  public enum Field: Hashable, Sendable { case to, cc, bcc, subject, body }

  public struct Check: Equatable, Sendable {
    public let edit: EmailEdit?
    public let errors: [Field: String]
    public let changed: Bool
    public var canSend: Bool { errors.isEmpty && edit != nil }
  }

  public var to: String
  public var cc: String
  public var bcc: String
  public var subject: String
  public var body: String

  public init(_ ask: SendAsk) {
    to = ask.to.joined(separator: ", ")
    cc = ask.cc.joined(separator: ", ")
    bcc = ask.bcc.joined(separator: ", ")
    subject = ask.subject
    body = ask.body
  }

  static let maxRecipients = 20
  static let maxBodyBytes = 32_768
  private static let address = try! NSRegularExpression(
    pattern: #"^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$"#)

  static func parse(_ text: String) -> (list: [String], bad: [String]) {
    var list: [String] = []
    var bad: [String] = []
    for part in text.split(whereSeparator: { ",;\n".contains($0) }) {
      let entry = part.trimmingCharacters(in: .whitespaces)
      guard !entry.isEmpty else { continue }
      let range = NSRange(entry.startIndex..., in: entry)
      if entry.count <= 254, address.firstMatch(in: entry, range: range) != nil { list.append(entry) } else { bad.append(entry) }
    }
    return (list, bad)
  }

  public func check(against ask: SendAsk) -> Check {
    var errors: [Field: String] = [:]
    func people(_ field: Field, _ text: String, required: Bool) -> [String] {
      let parsed = Self.parse(text)
      if !parsed.bad.isEmpty {
        errors[field] = parsed.bad.contains { $0.contains("<") } ? "Use email addresses without display names."
          : "\(parsed.bad.count == 1 ? "This is not an email address" : "These are not email addresses"): \(parsed.bad.joined(separator: ", "))"
      } else if required, parsed.list.isEmpty {
        errors[field] = "Add at least one address."
      }
      return parsed.list
    }
    let toList = people(.to, to, required: true)
    let ccList = people(.cc, cc, required: false)
    let bccList = people(.bcc, bcc, required: false)
    if toList.count + ccList.count + bccList.count > Self.maxRecipients { errors[.to] = "Use up to \(Self.maxRecipients) recipients." }
    if subject.isEmpty || subject.count > 200 || subject != subject.trimmingCharacters(in: .whitespaces) || subject.contains(where: \.isNewline) {
      errors[.subject] = "Use a one-line subject of up to 200 characters, with no spaces at the ends."
    }
    if body.isEmpty || body.utf8.count > Self.maxBodyBytes { errors[.body] = body.isEmpty ? "Write a message." : "Use a message of up to 32 KiB." }
    let changed = toList != ask.to || ccList != ask.cc || bccList != ask.bcc || subject != ask.subject || body != ask.body
    let edit = errors.isEmpty ? EmailEdit(to: toList, cc: ccList.isEmpty ? nil : ccList, bcc: bccList.isEmpty ? nil : bccList, subject: subject, body: body) : nil
    return Check(edit: edit, errors: errors, changed: changed)
  }
}

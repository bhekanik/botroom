import Foundation

public struct CredentialAsk: Equatable, Sendable {
  public enum Kind: String, Sendable { case new, grant }

  public struct Field: Equatable, Sendable, Identifiable {
    public let name: String
    public let label: String
    public let secret: Bool
    public let hint: String?
    public var id: String { name }
  }

  public struct HowTo: Equatable, Sendable {
    public let link: URL?
    public let steps: [String]
  }

  public let bot: TrustBot
  public let kind: Kind
  public let name: String
  public let label: String
  public let purpose: String
  public let fields: [Field]
  public let uses: [String]
  public let howTo: HowTo?
  public let stays: Bool
  public let oneTime: Bool
  public let autoFillArmed: Bool
  public let waiting: Bool

  public var title: String { kind == .grant ? "Let \(bot.name) use \(label)?" : label }
  public var instruction: String {
    if kind == .grant { return "Choose whether to allow access to the saved details." }
    if oneTime { return "Enter the one-time code below. It will be used once and not saved." }
    return "Enter your own details in the fields below."
  }
  public var allow: String {
    if kind == .grant { return "Let \(bot.name) use this" }
    if oneTime { return autoFillArmed ? "Submit & sign in" : "Submit once" }
    return autoFillArmed ? "Save & sign in" : "Save to vault"
  }
  public var home: (name: String, section: String) { name == "firecrawl_api_key" ? ("Job search", "job-search") : ("Secrets", "secrets") }

  public var storage: String {
    let used = uses.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))
    if oneTime {
      return "Used once and cleared immediately. Not saved to your vault or chat. Only \(bot.name) can use it\(used.isEmpty ? "" : " for \(used)") and never sees it."
    }
    return kind == .grant
      ? "Already in your vault, and \(bot.name) could use it\(used.isEmpty ? "" : " for \(used)") without seeing it. Anything else asks you first."
      : "Stored encrypted in your vault, not in the chat. Only \(bot.name) can use it\(used.isEmpty ? "" : ", for \(used),") and never sees it. Anything else asks you first."
  }
}

enum CredentialCardParser {
  static func cards(_ data: [String: Any], trust: TrustContext) -> [DecisionCard] {
    JSON.objects(data["credentialRequests"]).compactMap { card($0, trust: trust) }
  }

  static func card(_ row: [String: Any], trust: TrustContext) -> DecisionCard? {
    guard let id = JSON.string(row["id"]), let status = JSON.string(row["status"]) else { return nil }
    guard let chatId = JSON.string(row["chatId"]), let fingerprint = JSON.string(row["fingerprint"]), let ask = ask(row, trust: trust) else {
      return DecisionCardParser.handOff(row, prefix: "credential", need: "Needs a credential from you")
    }
    return DecisionCard(id: "credential-\(id)", source: .credential, rawId: id, chatId: chatId, created: JSON.date(row["created"]), deadline: nil,
                        fingerprint: fingerprint, revision: 0, status: DecisionCard.Status(status), intent: nil, content: .credential(ask))
  }

  private static func ask(_ row: [String: Any], trust: TrustContext) -> CredentialAsk? {
    guard let kind = JSON.string(row["kind"]).flatMap(CredentialAsk.Kind.init(rawValue:)), let bot = trust.bot(row["botId"], chatId: nil),
          let name = JSON.string(row["name"]), let label = JSON.string(row["label"]), TrustShape.isShown(label), let purpose = JSON.string(row["purpose"]),
          let listed = row["fields"] as? [Any], let fields = TrustShape.rows(listed)?.compactMap(field), fields.count == listed.count, !fields.isEmpty,
          Set(fields.map(\.name)).count == fields.count, let use = row["use"] as? [String: Any], TrustShape.only(use, ["hosts", "commands"]),
          let hosts = TrustShape.texts(use["hosts"], where: TrustShape.isPlain), let commands = TrustShape.texts(use["commands"], where: TrustShape.isShown) else { return nil }
    let retention = JSON.string(row["retention"])
    guard retention == nil || retention == "until_removed" || retention == "one_time" else { return nil }
    let oneTime = retention == "one_time"
    let autoFillArmed = (row["autoFillArmed"] as? Bool) == true
    var howTo: CredentialAsk.HowTo?
    if let value = row["howTo"], !(value is NSNull) {
      guard let guide = value as? [String: Any], let steps = TrustShape.texts(guide["steps"], where: TrustShape.isShown) else { return nil }
      howTo = CredentialAsk.HowTo(link: JSON.string(guide["url"]).flatMap(link), steps: steps)
    }
    return CredentialAsk(bot: bot, kind: kind, name: name, label: label, purpose: purpose, fields: fields,
                         uses: hosts + commands.map { "\($0) on your computer" }, howTo: howTo, stays: retention == "until_removed",
                         oneTime: oneTime, autoFillArmed: autoFillArmed,
                         waiting: ["pending", "submitting"].contains(JSON.string(row["delivery"]) ?? ""))
  }

  private static func field(_ row: [String: Any]) -> CredentialAsk.Field? {
    guard let name = JSON.string(row["name"]), let label = JSON.string(row["label"]), TrustShape.isShown(label), let secret = row["secret"] as? Bool else { return nil }
    return CredentialAsk.Field(name: name, label: label, secret: secret, hint: JSON.string(row["hint"]))
  }

  private static func link(_ text: String) -> URL? {
    guard let parts = URLComponents(string: text), parts.scheme == "https", parts.user == nil, parts.password == nil, parts.host?.isEmpty == false else { return nil }
    return parts.url
  }
}

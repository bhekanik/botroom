import Foundation

public struct PlanLine: Equatable, Sendable {
  public enum Origin: Equatable, Sendable {
    case named, proposed, outside
    case token(String?)
  }

  public let sink: GrantOffer.Sink
  public let hosts: [String]
  public let recipients: [String]
  public let methods: [String]
  public let address: String?
  public let origin: Origin

  public var words: String {
    if sink == .read { return "Read \(hosts.joined(separator: ", "))" }
    return recipients.isEmpty ? "Send to \(hosts.joined(separator: ", "))" : "Send email to \(recipients.joined(separator: ", "))"
  }

  public func originWords(_ bot: String) -> String {
    switch origin {
    case .named: "You named it"
    case .outside: "Came from a page it read"
    case .token(let name): "From a message sent with \(name ?? "a token")"
    case .proposed: "\(bot) proposes"
    }
  }

  public var limit: String? {
    if sink == .read { return address == nil && origin == .named ? "Any address there, query included" : nil }
    return methods.isEmpty ? nil : "\(methods.joined(separator: ", ")) requests, with their bodies"
  }

  init?(_ row: [String: Any]) {
    guard TrustShape.only(row, ["sink", "hosts", "recipients", "methods", "address", "origin", "token"]),
          let sink = JSON.string(row["sink"]).flatMap(GrantOffer.Sink.init(rawValue:)),
          let hosts = TrustShape.texts(row["hosts"], where: TrustShape.isHost), hosts.count <= GrantOffer.hostLimit,
          let recipients = TrustShape.texts(row["recipients"], where: TrustShape.isRecipient), recipients.count <= GrantOffer.hostLimit,
          hosts.isEmpty != recipients.isEmpty,
          let methods = TrustShape.texts(row["methods"], where: { ["POST", "PUT", "PATCH"].contains($0) }) else { return nil }
    switch JSON.string(row["origin"]) {
    case "named": origin = .named
    case "proposed": origin = .proposed
    case "outside": origin = .outside
    case "token":
      let name = JSON.string(row["token"])
      guard name.map(TrustShape.isShown) ?? true else { return nil }
      origin = .token(name)
    default: return nil
    }
    let address = JSON.string(row["address"])
    if sink == .read {
      guard methods.isEmpty, recipients.isEmpty else { return nil }
    } else {
      guard row["address"] == nil, hosts.isEmpty == methods.isEmpty else { return nil }
    }
    if row["address"] != nil {
      guard let address, TrustShape.isPlain(address), address.count <= 2000, let url = URLComponents(string: address), url.scheme == "https",
            url.user == nil, url.password == nil, hosts == [url.host ?? ""] else { return nil }
    }
    self.sink = sink
    self.hosts = hosts
    self.recipients = recipients
    self.methods = methods
    self.address = address
  }
}

public struct GoalChoice: Equatable, Sendable {
  public static let dayChoices = [7, 10, 14, 30]
  public static let spendChoices = [2_000_000, 5_000_000, 10_000_000, 20_000_000]

  public var endsInDays: Int
  public var spendLimitMicros: Int

  public init(endsInDays: Int, spendLimitMicros: Int) {
    self.endsInDays = endsInDays
    self.spendLimitMicros = spendLimitMicros
  }

  var isOffered: Bool { Self.dayChoices.contains(endsInDays) && Self.spendChoices.contains(spendLimitMicros) }
}

public struct GoalPlan: Equatable, Sendable {
  public enum State: String, Sendable { case working, limit, ended }

  public let workItemId: String
  public let title: String
  public let doneWhen: String
  public let choice: GoalChoice
  public let endsAt: Date?
  public let state: State
  public let endReason: String?

  public var named: String { "the \(title.prefix(1).lowercased())\(title.dropFirst())" }

  public var doneWords: String {
    let text = doneWhen.prefix(1).lowercased() + doneWhen.dropFirst()
    return "Done when \(text.hasSuffix(".") ? text : text + ".")"
  }

  public static func dollars(_ micros: Int, locale: Locale = .current) -> String {
    let whole = micros.isMultiple(of: 1_000_000)
    return "$" + (Double(micros) / 1_000_000).formatted(.number.precision(.fractionLength(whole ? 0 : 2)).grouping(.never).locale(locale))
  }

  public static func day(_ date: Date, zone: TimeZone, locale: Locale = .current) -> String {
    date.formatted(Date.FormatStyle(locale: locale, timeZone: zone).weekday(.abbreviated).day().month(.abbreviated))
  }

  public static func end(inDays days: Int, from now: Date = .now, zone: TimeZone, locale: Locale = .current) -> String {
    "\(day(now.addingTimeInterval(Double(days) * 86_400), zone: zone, locale: locale)) · \(days) days"
  }

  init?(_ value: Any?, pending: Bool) {
    guard let row = value as? [String: Any], !pending || TrustShape.only(row, ["workItemId", "title", "doneWhen", "endsInDays", "spendLimitMicros"]),
          let workItemId = JSON.string(row["workItemId"]), let title = JSON.string(row["title"]), TrustShape.isShown(title), let doneWhen = row["doneWhen"] as? String,
          let days = JSON.count(row["endsInDays"]), let spend = JSON.count(row["spendLimitMicros"]) else { return nil }
    if row["state"] != nil { guard JSON.string(row["state"]).flatMap(State.init(rawValue:)) != nil else { return nil } }
    self.workItemId = workItemId
    self.title = title
    self.doneWhen = doneWhen
    choice = GoalChoice(endsInDays: days, spendLimitMicros: spend)
    endsAt = JSON.date(row["endsAt"])
    state = JSON.string(row["state"]).flatMap(State.init(rawValue:)) ?? .working
    endReason = JSON.string(row["endReason"])
  }
}

public struct PlanAsk: Equatable, Sendable {
  public let bot: TrustBot
  public let marked: Bool
  public let lines: [PlanLine]
  public let goal: GoalPlan?
  public let granted: Granted?
  public let live: Bool
  public let ended: Bool

  public var title: String {
    goal != nil ? "Keep working on this while you’re away?" : "This task needs \(lines.count) \(lines.count == 1 ? "thing" : "things") from you"
  }

  public var eyebrow: String { goal != nil ? "\(bot.name) has a plan for the next few days" : "\(bot.name) has a plan" }

  public var clause: String {
    let parts = lines.map { $0.words.prefix(1).lowercased() + $0.words.dropFirst() }
    guard parts.count > 2 else { return parts.joined(separator: " and ") }
    return "\(parts.dropLast().joined(separator: ", ")) and \(parts[parts.count - 1])"
  }

  public var late: String { "\(bot.name) has already read outside content. Check each line: some of them did not come from you." }
  public var never: String {
    "Works on \(bot.name)’s own computer. It never pays, deletes your things, changes settings or emails anyone not listed. Anything else waits for you."
  }
  public var footer: String {
    goal != nil ? "It all ends when the work is done, on the date above, or when you press Stop." : "Each one ends with this task. Anything not listed still asks."
  }

  init?(payload: [String: Any], status: DecisionCard.Status, chatId: Any?, trust: TrustContext) {
    let fields = ["kind", "rootRunId", "account", "botId", "principals", "intent", "marked", "lines", "goal", "labels"]
    guard JSON.string(payload["kind"]) == "task", status != .pending || TrustShape.only(payload, fields), let bot = trust.bot(payload["botId"], chatId: chatId),
          let marked = payload["marked"] as? Bool, let listed = payload["lines"] as? [Any],
          let lines = TrustShape.rows(listed).map({ $0.compactMap(PlanLine.init) }), lines.count == listed.count else { return nil }
    var goal: GoalPlan?
    if payload["goal"] != nil {
      guard let parsed = GoalPlan(payload["goal"], pending: status == .pending), status != .pending || parsed.choice.isOffered else { return nil }
      goal = parsed
    }
    guard !lines.isEmpty || goal != nil else { return nil }
    let ids = JSON.strings(payload["capabilityIds"])
    self.bot = bot
    self.marked = marked
    self.lines = lines
    self.goal = goal
    let isLive = payload["live"] as? Bool ?? !ids.isEmpty
    granted = payload["granted"] as? Bool == true
      ? Granted(expiresAt: JSON.date(payload["grantedExpiresAt"]), capabilityIds: ids, live: isLive, revoked: payload["revoked"] as? Bool == true) : nil
    live = isLive
    ended = payload["taskEnded"] as? Bool ?? false
  }
}

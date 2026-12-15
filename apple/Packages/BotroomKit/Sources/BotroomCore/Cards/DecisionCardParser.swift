import Foundation

public struct DecisionCardSet: Equatable, Sendable {
  public let cards: [DecisionCard]
  var records: TranscriptRecords? = nil
  var waiting: Set<String> = []
  var setup: DecisionCard? = nil
  public static let empty = DecisionCardSet(cards: [])

  func card(_ id: String) -> DecisionCard? { cards.first { $0.id == id } ?? (setup?.id == id ? setup : nil) }

  public static func decode(_ body: Data) -> DecisionCardSet? {
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any] else { return nil }
    let trust = TrustContext(data)
    var cards: [DecisionCard] = []
    for row in JSON.objects(data["policyCards"]) {
      if let card = DecisionCardParser.policy(row, trust: trust) { cards.append(card) }
    }
    for row in JSON.objects(data["approvals"]) {
      if let card = DecisionCardParser.approval(row, workers: trust.workers) { cards.append(card) }
    }
    cards += AskCardParser.cards(data)
    cards += SkillCardParser.cards(data)
    cards += CredentialCardParser.cards(data, trust: trust)
    cards += RuleCardParser.cards(data)
    cards.sort { ($0.created ?? .distantFuture) < ($1.created ?? .distantFuture) }
    let waiting = Set(JSON.objects((data["attention"] as? [String: Any])?["items"]).compactMap { JSON.string($0["target"]) })
    return DecisionCardSet(cards: cards, records: TranscriptRecords(data), waiting: waiting, setup: SetupCardParser.card(data))
  }
}

enum JSON {
  static func objects(_ value: Any?) -> [[String: Any]] { (value as? [Any])?.compactMap { $0 as? [String: Any] } ?? [] }
  static func string(_ value: Any?) -> String? {
    guard let text = value as? String, !text.isEmpty else { return nil }
    return text
  }
  static func strings(_ value: Any?) -> [String] { (value as? [Any])?.compactMap { $0 as? String } ?? [] }
  static func number(_ value: Any?) -> Double? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(), number.doubleValue.isFinite else { return nil }
    return number.doubleValue
  }
  static func count(_ value: Any?) -> Int? {
    guard let number = number(value), number >= 0, number <= 9_007_199_254_740_991, number.rounded() == number else { return nil }
    return Int(number)
  }
  static func date(_ value: Any?) -> Date? {
    guard let ms = number(value), abs(ms) <= 8.64e15 else { return nil }
    return Date(timeIntervalSince1970: ms / 1000)
  }
  static func flat(_ value: Any?, max: Int = 200) -> String? {
    guard let text = value as? String else { return nil }
    let cleaned = text.unicodeScalars.map { $0.value < 0x20 || $0.value == 0x7f ? " " : String($0) }.joined()
      .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    guard !cleaned.isEmpty else { return nil }
    return cleaned.count > max ? String(cleaned.prefix(max - 1)) + "…" : cleaned
  }
}

enum DecisionCardParser {
  private static let vague = try! NSRegularExpression(
    pattern: #"^(?:needs?\s+(?:exact\s+)?(?:owner\s+)?(?:review|approval)|(?:owner\s+)?approval\s+(?:is\s+)?(?:needed|required)|requires?\s+(?:owner\s+)?approval|needs?\s+your\s+(?:approval|review)|review\s+(?:this|the)\s+(?:exact\s+)?(?:action|command))(?:[.!])?$"#,
    options: .caseInsensitive)

  static func handOff(_ row: [String: Any], prefix: String, need: String) -> DecisionCard? {
    guard let id = JSON.string(row["id"]), JSON.string(row["status"]) == "pending" else { return nil }
    return DecisionCard(id: "\(prefix)-\(id)", source: .other, rawId: id, chatId: JSON.string(row["chatId"]), created: JSON.date(row["created"]),
                        deadline: nil, fingerprint: "", revision: 0, status: .pending, intent: nil, content: .handOff(HandOffAsk(need: need)))
  }

  static func policy(_ row: [String: Any], trust: TrustContext) -> DecisionCard? {
    guard let id = JSON.string(row["id"]), let fingerprint = JSON.string(row["fingerprint"]) else { return nil }
    let status = DecisionCard.Status(JSON.string(row["status"]) ?? "")
    let payload = row["payload"] as? [String: Any] ?? [:]
    func make(_ content: DecisionCard.Content, intent: String? = nil) -> DecisionCard {
      DecisionCard(id: "policy-\(id)", source: .policy, rawId: id, chatId: JSON.string(row["chatId"]), created: JSON.date(row["created"]),
                   deadline: JSON.date(row["deadline"]), fingerprint: fingerprint, revision: Int(JSON.number(row["revision"]) ?? 0),
                   status: status, intent: intent, content: content)
    }
    if status != .pending, let crossing = JSON.string((payload["blocked"] as? [String: Any])?["crossing"]) {
      return make(.blocked(crossing))
    }
    let kind = JSON.string(payload["kind"]) ?? ""
    let intent = JSON.flat(payload["intent"], max: 90)
    let labels = payload["labels"] as? [String: Any]
    let read = JSON.objects(labels?["sources"]).compactMap { JSON.string($0["name"]) }
    let privateRead = (JSON.string(labels?["confidentiality"]) ?? "private") != "public"
    let offer = GrantOffer(payload["capabilityOffer"])
    let grantOnly = payload["grantOnly"] as? Bool == true
    let describesGrant = payload["capabilityOffer"] == nil ? !grantOnly : offer != nil && (!grantOnly || trust.bot(payload["botId"], chatId: row["chatId"]) != nil)
    let granted = payload["granted"] as? Bool == true
      ? Granted(expiresAt: JSON.date(payload["grantedExpiresAt"]), capabilityIds: JSON.strings(payload["capabilityIds"]),
                live: payload["live"] as? Bool ?? true, revoked: payload["revoked"] as? Bool == true) : nil

    let shell = (payload["input"] as? [String: Any]).flatMap { JSON.string($0["kind"]) == "shell" ? JSON.string($0["command"]) : nil }
    let always = shell.flatMap { ExactCommand(payload["rememberRule"], command: $0, bot: trust.bot(ofJob: payload["jobId"], chatId: row["chatId"])) }
    if status == .pending, kind == "job", shell != nil, payload["rememberRule"] != nil, always == nil {
      return make(.handOff(HandOffAsk(need: "Needs your approval")), intent: intent)
    }
    if status == .pending, !describesGrant, kind == "tool" || kind == "job" {
      return make(.handOff(HandOffAsk(need: "Needs your approval")), intent: intent)
    }
    if kind == "job", let input = payload["input"] as? [String: Any], JSON.string(input["kind"]) == "shell", let command = JSON.string(input["command"]) {
      let computer = payload["computer"] as? [String: Any]
      let computerId = JSON.string(computer?["id"]) ?? JSON.string(input["workerId"])
      let review = payload["review"] as? [String: Any]
      let cwd = JSON.string(input["cwd"])
      return make(.command(CommandAsk(
        command: command, folder: cwd == "~" ? nil : cwd, computer: JSON.string(computer?["name"]) ?? "your computer", computerId: computerId,
        jobId: JSON.string(payload["jobId"]), reason: JSON.string(review?["reason"]) ?? "", flagged: JSON.strings(review?["flagged"]),
        offer: offer, granted: granted, read: read, privateData: privateRead || offer?.privateData == true,
        ownsComputer: computerId.map { trust.workers[$0] != nil } ?? false, bot: trust.bot(ofJob: payload["jobId"], chatId: row["chatId"]),
        always: trust.owner && offer == nil ? always : nil, remembered: payload["remembered"] as? Bool == true,
        ran: JSON.string(payload["jobId"]).flatMap { trust.jobs[$0] }.flatMap { JSON.string($0["status"]) })),
        intent: intent ?? JSON.flat(input["intent"], max: 90))
    }
    if kind == "tool", let tool = JSON.string(payload["tool"]) {
      let review = payload["review"] as? [String: Any]
      let args = payload["args"] as? [String: Any] ?? [:]
      if tool == "gmail_send", review?["write"] as? Bool == true {
        return make(.send(SendAsk(
          from: JSON.string(args["from"]) ?? "", to: JSON.strings(args["to"]), cc: JSON.strings(args["cc"]), bcc: JSON.strings(args["bcc"]),
          subject: JSON.string(args["subject"]) ?? "", body: JSON.string(args["body"]) ?? "", read: read,
          outcome: JSON.string(payload["outcome"]), offer: offer, granted: granted,
          bot: trust.bot(payload["botId"], chatId: row["chatId"]))), intent: intent)
      }
      let destination = review?["destination"]
      let destinationText = (destination as? String).flatMap { $0.isEmpty ? nil : $0 } ?? { () -> String? in
        let joined = JSON.strings(destination).joined(separator: ", ")
        return joined.isEmpty ? nil : joined
      }()
      let isWrite = review?["write"] as? Bool == true
      return make(.tool(ToolAsk(
        tool: tool, words: JSON.string(review?["words"]), destination: destinationText, title: JSON.string(review?["title"]),
        arguments: prettyArguments(args), reason: JSON.string(review?["reason"]) ?? "", offer: offer, granted: granted,
        grantOnly: grantOnly, outcome: JSON.string(payload["outcome"]), read: read,
        privateData: privateRead || offer?.privateData == true || isWrite, grantWords: JSON.string(review?["grant"]).flatMap { $0.utf16.count <= 120 ? $0 : nil },
        bot: trust.bot(payload["botId"], chatId: row["chatId"]), isConnectionWrite: isWrite)), intent: intent)
    }
    if let content = trustContent(kind, payload, status: status, chatId: row["chatId"], trust: trust) {
      return make(content, intent: JSON.flat(payload["intent"], max: 300))
    }
    if !carriesGrant(payload) {
      if let review = ReviewAsk(payload: payload) { return make(.review(review)) }
      if kind == "job", let sheet = SheetAsk(payload: payload, jobs: trust.jobs) { return make(.sheet(sheet)) }
    }
    guard status == .pending else { return nil }
    return make(.handOff(HandOffAsk(need: "Needs your approval")), intent: intent)
  }

  static func approval(_ row: [String: Any], workers: [String: String]) -> DecisionCard? {
    guard let id = JSON.string(row["id"]), let fingerprint = JSON.string(row["fingerprint"]) else { return nil }
    let status = DecisionCard.Status(JSON.string(row["status"]) ?? "")
    let payload = row["payload"] as? [String: Any] ?? [:]
    let details = payload["details"] as? [String: Any] ?? [:]
    let review = row["review"] as? [String: Any]
    let workerId = JSON.string(row["workerId"])
    let held = JSON.string(row["checkError"]) != nil || (status == .pending && review == nil)
    let command = JSON.string(review?["command"]) ?? approvalCommand(details)
    let intent = intentOf(details)
    let content: DecisionCard.Content
    if held {
      content = .handOff(HandOffAsk(need: "Needs your approval"))
    } else {
      content = .command(CommandAsk(
        command: command ?? "", folder: nil, computer: workerId.flatMap { workers[$0] } ?? "your computer", computerId: workerId, jobId: JSON.string(row["jobId"]),
        reason: JSON.string(review?["reason"]) ?? "", flagged: JSON.strings(review?["flagged"]), offer: nil, granted: nil, read: [], privateData: false,
        ownsComputer: workerId.map { workers[$0] != nil } ?? false, bot: nil, always: nil, remembered: false, ran: nil))
    }
    guard status == .pending || command != nil else { return nil }
    return DecisionCard(id: "approval-\(id)", source: .approval, rawId: id, chatId: nil, created: JSON.date(row["created"]),
                        deadline: JSON.date(payload["deadline"]), fingerprint: fingerprint, revision: Int(JSON.number(row["updated"]) ?? 0),
                        status: status, intent: intent, content: content)
  }

  static func approvalCommand(_ details: [String: Any]) -> String? {
    if let command = details["command"] as? String, !command.trimmingCharacters(in: .whitespaces).isEmpty { return command }
    let tool = details["toolName"] as? String ?? ""
    guard tool.range(of: "bash|shell|terminal|exec|command", options: [.regularExpression, .caseInsensitive]) != nil else { return nil }
    let input = details["input"] as? [String: Any] ?? [:]
    if let command = input["command"] as? String, !command.trimmingCharacters(in: .whitespaces).isEmpty { return command }
    return nil
  }

  static func intentOf(_ details: [String: Any]) -> String? {
    let input = details["input"] as? [String: Any] ?? [:]
    for value in [input["description"], details["reason"]] {
      guard let text = JSON.flat(value, max: 90) else { continue }
      if vague.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) == nil { return text }
    }
    return nil
  }

  static func carriesGrant(_ payload: [String: Any]) -> Bool {
    ["capabilityOffer", "capabilityIds", "grantOnly", "granted", "rememberRule"].contains { payload[$0] != nil }
  }

  static func trustContent(_ kind: String, _ payload: [String: Any], status: DecisionCard.Status, chatId: Any?, trust: TrustContext) -> DecisionCard.Content? {
    switch kind {
    case "task": PlanAsk(payload: payload, status: status, chatId: chatId, trust: trust).map { .plan($0) }
    case "access": AccessAsk(payload: payload, chatId: chatId, trust: trust).map { .access($0) }
    case "secret_fill": SecretFillAsk(payload: payload, chatId: chatId, trust: trust).map { .secretFill($0) }
    case "narrowing": NarrowAsk(payload: payload, chatId: chatId, trust: trust).map { .narrow($0) }
    default: nil
    }
  }

  static func prettyArguments(_ args: [String: Any]) -> String {
    guard JSONSerialization.isValidJSONObject(args),
          let data = try? JSONSerialization.data(withJSONObject: args, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]),
          let text = String(data: data, encoding: .utf8) else { return "" }
    return text
  }
}

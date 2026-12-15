import Foundation

public enum GoalAct: String, Equatable, Sendable { case stop, raise }

private struct NarrowBody: Encodable {
  let fingerprint: String
  let workspaceId: String
  let path: String
}

private struct CredentialBody: Encodable {
  let chatId: String
  let fingerprint: String
  let actionId: String
  let action: String
  let values: [String: String]?
}

private struct GoalBody: Encodable { let action: String }

extension CardAnswer {
  var isTrust: Bool {
    switch self {
    case .grant, .alwaysAllow, .goAhead, .dontGoAhead, .narrow, .saveSecret, .useSecret, .cancelSecret: true
    default: false
    }
  }

  var isPolicy: Bool { if case .policy = self { true } else { false } }
}

extension DecisionCard {
  var isTrust: Bool {
    switch content {
    case .plan, .access, .secretFill, .narrow, .credential: true
    default: false
    }
  }

  public var grantOffer: (offer: GrantOffer, bot: TrustBot, crossing: String)? {
    switch content {
    case .command(let ask):
      guard source == .policy, ask.ownsComputer, let offer = ask.offer, !offer.expiries.isEmpty, let bot = ask.bot, bot.mine else { return nil }
      return (offer, bot, offer.sinkWords)
    case .tool(let ask):
      guard let offer = ask.offer, !offer.expiries.isEmpty, let bot = ask.bot, bot.mine else { return nil }
      return (offer, bot, ask.grantWords ?? offer.sinkWords)
    case .send(let ask):
      guard let offer = ask.offer, !offer.expiries.isEmpty, let bot = ask.bot, bot.mine else { return nil }
      return (offer, bot, offer.sinkWords)
    default: return nil
    }
  }

  public var alwaysAllow: ExactCommand? {
    guard source == .policy, isPending, case .command(let ask) = content, ask.ownsComputer else { return nil }
    return ask.always
  }

  func accepts(_ answer: CardAnswer, secret: SecretValues?) -> Bool {
    switch (answer, content) {
    case (.grant(let choice), _): return grantOffer?.offer.expiries.contains(choice.expiry) == true
    case (.alwaysAllow, .command): return alwaysAllow != nil
    case (.goAhead(let choice), .plan(let plan)): return plan.goal == nil ? choice == nil : choice?.isOffered == true
    case (.dontGoAhead, .plan), (.policy, .review), (.policy, .sheet), (.policy, .access), (.policy, .secretFill): return true
    case (.narrow(let workspace, let folder), .narrow): return NarrowEntry(entry: "\(workspace)\n\(folder)").isComplete
    case (.policy(false), .narrow): return true
    case (.saveSecret, .credential(let ask)): return ask.kind == .new && ask.fields.allSatisfy { secret?.fields[$0.name]?.isEmpty == false }
    case (.useSecret, .credential(let ask)): return ask.kind == .grant && secret == nil
    case (.cancelSecret, .credential): return secret == nil
    default: return false
    }
  }
}

extension CardsClient {
  func sendTrust(_ answer: CardAnswer, secret: SecretValues?, to card: DecisionCard, chatId: String, at address: BotroomAddress, cookie: String) async -> AskReply {
    let id = NotificationsClient.segment(card.rawId)
    func decide(_ decision: ApprovalAnswer, _ fill: (inout PolicyCardDecisionBody) -> Void = { _ in }) async -> AskReply {
      var body = PolicyCardDecisionBody(fingerprint: card.fingerprint, decision: decision.rawValue)
      fill(&body)
      return await post("/api/v1/policy-cards/\(id)/decision", body, address, cookie)
    }
    func credential(_ action: String, _ values: [String: String]? = nil) async -> AskReply {
      await post("/api/v1/credential-requests/\(id)/answer",
                 CredentialBody(chatId: chatId, fingerprint: card.fingerprint, actionId: UUID().uuidString.lowercased(), action: action, values: values), address, cookie)
    }
    switch answer {
    case .policy(let allowed): return await decide(allowed ? .allow : .deny)
    case .grant(let choice):
      return await decide(.allow) {
        $0.remember = false
        $0.grant = true
        $0.expiry = choice.expiry.rawValue
        $0.scope = choice.scope.rawValue
      }
    case .alwaysAllow: return await decide(.allow) { $0.remember = true }
    case .goAhead(let choice):
      return await decide(.allow) { body in
        body.goal = choice.map { PolicyCardDecisionBody.GoalTerms(endsInDays: $0.endsInDays, spendLimitMicros: $0.spendLimitMicros) }
      }
    case .dontGoAhead: return await decide(.deny)
    case .narrow(let workspace, let folder):
      return await post("/api/v1/policy-cards/\(id)/narrow", NarrowBody(fingerprint: card.fingerprint, workspaceId: workspace, path: folder), address, cookie)
    case .saveSecret:
      guard let secret else { return .notSent }
      return await credential("save", secret.fields)
    case .useSecret: return await credential("allow")
    case .cancelSecret: return await credential("cancel")
    default: return .notSent
    }
  }
}

enum TrustVerdict {
  static func isStale(_ message: String) -> Bool {
    ["Review is stale", "Narrowing question is stale", "This credential request is stale"].contains { message.hasPrefix($0) }
  }

  static func receipt(_ row: [String: Any], card: DecisionCard, answer: CardAnswer, now: Date = .now) -> Bool {
    guard JSON.string(row["id"]) == card.rawId, let status = JSON.string(row["status"]).map(DecisionCard.Status.init) else { return false }
    let payload = row["payload"] as? [String: Any] ?? [:]
    switch answer {
    case .grant(let choice):
      let ids = JSON.strings(payload["capabilityIds"])
      return status == .approved && payload["granted"] as? Bool == true && !ids.isEmpty
        && choice.expiry.matches(Granted(expiresAt: JSON.date(payload["grantedExpiresAt"]), capabilityIds: ids), now: now)
    case .goAhead(let choice):
      guard status == .approved, payload["granted"] as? Bool == true else { return false }
      let goal = payload["goal"] as? [String: Any]
      return choice.map { JSON.count(goal?["endsInDays"]) == $0.endsInDays && JSON.count(goal?["spendLimitMicros"]) == $0.spendLimitMicros } ?? true
    case .alwaysAllow: return status == .approved && payload["remembered"] as? Bool == true
    case .dontGoAhead: return status == .denied
    case .narrow, .saveSecret, .useSecret: return status == .approved
    case .cancelSecret: return status == .cancelled
    default: return false
    }
  }

  static func reread(_ now: DecisionCard, card: DecisionCard, answer: CardAnswer, message: String?, at date: Date = .now) -> AskResult? {
    guard answer.isTrust else { return nil }
    if message == nil, landed(answer, now: now, at: date) { return AskResult(.settled, card: now) }
    guard now.isPending else {
      switch now.status {
      case .expired, .invalidated: return AskResult(.expired)
      case .cancelled where now.source != .credential: return AskResult(.expired)
      default: return AskResult(.changed)
      }
    }
    let same = now.fingerprint == card.fingerprint && now.revision == card.revision && now.content == card.content
    return same && !(message.map(isStale) ?? false) ? AskResult(.failed, message: message) : AskResult(.changed)
  }

  private static func landed(_ answer: CardAnswer, now: DecisionCard, at date: Date) -> Bool {
    switch (answer, now.content) {
    case (.grant(let choice), .command(let ask)): return now.status == .approved && ask.granted.map { !$0.capabilityIds.isEmpty && choice.expiry.matches($0, now: date) } ?? false
    case (.grant(let choice), .tool(let ask)): return now.status == .approved && ask.granted.map { !$0.capabilityIds.isEmpty && choice.expiry.matches($0, now: date) } ?? false
    case (.grant(let choice), .send(let ask)): return now.status == .approved && ask.granted.map { !$0.capabilityIds.isEmpty && choice.expiry.matches($0, now: date) } ?? false
    case (.alwaysAllow, .command(let ask)): return now.status == .approved && ask.remembered
    case (.goAhead(let choice), .plan(let plan)): return now.status == .approved && plan.granted != nil && plan.goal?.choice == choice
    case (.dontGoAhead, .plan): return now.status == .denied
    case (.narrow, .narrow), (.saveSecret, .credential), (.useSecret, .credential): return now.status == .approved
    case (.cancelSecret, .credential): return now.status == .cancelled
    default: return false
    }
  }
}

extension ApprovalAnswerer {
  public func act(_ act: GoalAct, on goal: GoalPlan, card: DecisionCard, readChatId: String, profile: ConnectionProfile, cookie: String) async -> Outcome {
    let path = "/api/v1/goals/\(NotificationsClient.segment(goal.workItemId))"
    func landed(state: GoalPlan.State?, spend: Int?) -> Bool {
      act == .stop ? state == .ended : spend.map { $0 > goal.choice.spendLimitMicros } ?? false
    }
    switch await cards.post(path, GoalBody(action: act.rawValue), profile.address, cookie) {
    case .receipt(let data):
      let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
      let row = (root?["data"] as? [String: Any]) ?? [:]
      if JSON.string(row["workItemId"]) == goal.workItemId,
         landed(state: JSON.string(row["state"]).flatMap(GoalPlan.State.init(rawValue:)), spend: JSON.count(row["spendLimitMicros"])) { return .settled }
    case .signedOut: return .signedOut
    case .notSent, .refused: return .failed
    case .lost: break
    }
    switch await cards.read(chatId: readChatId, at: profile.address, cookie: cookie) {
    case .signedOut: return .signedOut
    case .failed: return .unknown
    case .cards(let set):
      guard case .plan(let plan)? = set.cards.first(where: { $0.id == card.id })?.content, let now = plan.goal else { return .unknown }
      return landed(state: now.state, spend: now.choice.spendLimitMicros) ? .settled : .failed
    }
  }

  func undo(capabilityIds: [String], profile: ConnectionProfile, cookie: String) async -> Outcome {
    let outcome = await revoke(capabilityIds: capabilityIds, profile: profile, cookie: cookie)
    guard outcome == .unknown || outcome == .failed else { return outcome }
    switch await stillGranted(capabilityIds, profile: profile, cookie: cookie) {
    case true: return .failed
    case false: return .settled
    case nil: return outcome
    }
  }

  private func stillGranted(_ capabilityIds: [String], profile: ConnectionProfile, cookie: String) async -> Bool? {
    guard case .success(let body) = await client.sendData("GET", "/api/v1/trust", body: Optional<EmailEdit>.none, address: profile.address, cookie: cookie, timeout: 10),
          let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any], let data = root["data"] as? [String: Any],
          let listed = data["capabilities"] as? [Any], let rows = TrustShape.rows(listed) else { return nil }
    return rows.contains { row in JSON.string(row["id"]).map(capabilityIds.contains) ?? false }
  }
}

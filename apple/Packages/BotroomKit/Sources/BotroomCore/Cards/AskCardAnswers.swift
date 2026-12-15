import BotroomContract
import Foundation

enum AskReply: Sendable {
  case receipt(Data)
  case signedOut
  case notSent
  case lost
  case refused(String)
}

public struct AskResult: Equatable, Sendable {
  public let outcome: ApprovalAnswerer.Outcome
  public let card: DecisionCard?
  public let message: String?

  init(_ outcome: ApprovalAnswerer.Outcome, card: DecisionCard? = nil, message: String? = nil) {
    self.outcome = outcome
    self.card = card
    self.message = message
  }
}

private struct SetupStepBody: Encodable {
  let botId: String
  let expectedRevision: Int
  let action: String
  let answer: String?
  let expectedResponsibilityRevision: Int?

  init(_ step: SetupStep, ask: SetupAsk, revision: Int) {
    botId = ask.botId
    expectedRevision = revision
    action = step.action
    if case .answer(let text) = step { answer = text } else { answer = nil }
    expectedResponsibilityRevision = step == .reconcile ? ask.currentRevision : nil
  }
}

private struct SkillApproval: Encodable {
  let chatId: String
  let edit: SkillChanges?
}

private struct SettingCardAppliedBody: Encodable {
  let applied = true
}

private struct ComputerAccessBody: Encodable {
  let access: String
}

private struct SecretBotsAllBody: Encodable {
  let allBots = true
}

private struct SecretBotsListBody: Encodable {
  let botIds: [String]
}

private struct BudgetLimitBody: Encodable {
  let source: String
  let monthlyUsd: Double?

  enum CodingKeys: String, CodingKey { case source, monthlyUsd }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(source, forKey: .source)
    try container.encode(monthlyUsd, forKey: .monthlyUsd)
  }
}

private struct HouseholdShareBody: Encodable {
  let service: String
  let enabled: Bool
}

private struct AppleHealthEnableBody: Encodable {
  let enabled: Bool
  let fitnessFocus: String?
}

private struct AppleHealthDisconnectCardBody: Encodable {
  let deleteData = false
}

extension CardsClient {
  func send(_ answer: CardAnswer, secret: SecretValues? = nil, to card: DecisionCard, chatId: String, at address: BotroomAddress, cookie: String) async -> AskReply {
    let id = NotificationsClient.segment(card.rawId)
    let chat = "/api/v1/chats/\(NotificationsClient.segment(chatId))"
    func question(_ action: String, _ text: String? = nil) async -> AskReply {
      await post("\(chat)/questions/\(id)/answer",
                 Components.Schemas.QuestionAnswer(action: action, answer: text, expectedRevision: card.revision, fingerprint: card.fingerprint), address, cookie)
    }
    switch answer {
    case .answer(let text): return await question("answer", text)
    case .back: return await question("back")
    case .cancelQuestion: return await question("cancel")
    case .timezone(let zone): return await post("\(chat)/setting-cards/\(id)/answer", Components.Schemas.SettingCardAnswer(value1: .init(timezone: zone)), address, cookie)
    case .cancelTimezone, .cancelSettingChange: return await post("\(chat)/setting-cards/\(id)/cancel", [String: String](), address, cookie)
    case .applySettingChange:
      guard case .settingChange(let ask) = card.content else { return .notSent }
      if !ask.isOpenOnly {
        let applied = await applySettingChange(ask, at: address, cookie: cookie)
        switch applied {
        case .receipt: break
        default: return applied
        }
      }
      return await post("\(chat)/setting-cards/\(id)/answer", SettingCardAppliedBody(), address, cookie)
    case .schedule(let approved): return await post("/api/v1/schedule-proposals/\(id)/decision", Components.Schemas.ScheduleDecision(approved: approved), address, cookie)
    case .scheduleChange(let approved): return await post("/api/v1/schedule-changes/\(id)/decision", Components.Schemas.ScheduleDecision(approved: approved), address, cookie)
    case .saveSkill(let changes): return await post("/api/v1/skill-drafts/\(id)/approve", SkillApproval(chatId: chatId, edit: changes), address, cookie)
    case .dismissSkill: return await post("/api/v1/skill-drafts/\(id)/reject", Components.Schemas.SkillDraftReject(chatId: chatId), address, cookie)
    case .keepRule(let keep): return await post("/api/v1/constraint-proposals/\(id)/decision", Components.Schemas.ConstraintDecision(chatId: chatId, keep: keep), address, cookie)
    case .setup(let step):
      guard case .setup(let ask) = card.content else { return .notSent }
      return await post("\(chat)/onboarding", SetupStepBody(step, ask: ask, revision: card.revision), address, cookie)
    case .policy, .grant, .alwaysAllow, .goAhead, .dontGoAhead, .narrow, .saveSecret, .useSecret, .cancelSecret:
      return await sendTrust(answer, secret: secret, to: card, chatId: chatId, at: address, cookie: cookie)
    }
  }

  func post(_ path: String, _ body: some Encodable, _ address: BotroomAddress, _ cookie: String) async -> AskReply {
    switch await notifications.exchange("POST", path, body: body, address: address, cookie: cookie, timeout: 20) {
    case .success(.ok(let data)): return .receipt(data)
    case .success(.botroomError(let status, let code, let message)):
      if status == 401 || code == "auth_required" { return .signedOut }
      return (400..<500).contains(status) && status != 408 ? .refused(message) : .lost
    case .success: return .lost
    case .failure(.offline): return .notSent
    case .failure(.refused): return .notSent
    case .failure: return .lost
    }
  }

  func confirmSettingChange(cardId: String, chatId: String, at address: BotroomAddress, cookie: String) async -> AskReply {
    let id = NotificationsClient.segment(cardId)
    let chat = "/api/v1/chats/\(NotificationsClient.segment(chatId))"
    return await post("\(chat)/setting-cards/\(id)/answer", SettingCardAppliedBody(), address, cookie)
  }

  func applySettingChange(_ ask: SettingChangeAsk, at address: BotroomAddress, cookie: String) async -> AskReply {
    switch ask.setting {
    case "computer_access":
      guard let workerId = ask.string("workerId"), let access = ask.string("access") else { return .refused("This setting card is incomplete.") }
      return await post("/api/v1/computers/\(NotificationsClient.segment(workerId))/access", ComputerAccessBody(access: access), address, cookie)
    case "auto_review":
      guard let enabled = ask.bool("enabled") else { return .refused("This setting card is incomplete.") }
      switch await policyRevision(at: address, cookie: cookie) {
      case .revision(let rev):
        return await post("/api/v1/policy/auto-review", Components.Schemas.PolicyAutoReview(enabled: enabled, expectedRevision: rev), address, cookie)
      case .reply(let failure):
        return failure
      }
    case "revoke_rule":
      guard let ruleId = ask.string("ruleId") else { return .refused("This setting card is incomplete.") }
      switch await policyRevision(at: address, cookie: cookie) {
      case .revision(let rev):
        return await post("/api/v1/policy/rules/\(NotificationsClient.segment(ruleId))/revoke", Components.Schemas.PolicyRuleRevoke(expectedRevision: rev), address, cookie)
      case .reply(let failure):
        return failure
      }
    case "secret_bots":
      guard let name = ask.string("name") else { return .refused("This setting card is incomplete.") }
      let path = "/api/v1/vault/secrets/\(NotificationsClient.segment(name))/update"
      if ask.bool("allBots") == true {
        return await post(path, SecretBotsAllBody(), address, cookie)
      }
      guard let botIds = ask.strings("botIds") else { return .refused("This setting card is incomplete.") }
      return await post(path, SecretBotsListBody(botIds: botIds), address, cookie)
    case "remove_secret":
      guard let name = ask.string("name") else { return .refused("This setting card is incomplete.") }
      return await post("/api/v1/vault/secrets/\(NotificationsClient.segment(name))/delete", [String: String](), address, cookie)
    case "budget":
      guard let source = ask.string("source") else { return .refused("This setting card is incomplete.") }
      let monthlyUsd: Double?
      if case .null = ask.input["monthlyUsd"] {
        monthlyUsd = nil
      } else if let amount = ask.number("monthlyUsd") {
        monthlyUsd = amount
      } else {
        return .refused("This setting card is incomplete.")
      }
      return await post("/api/v1/budgets", BudgetLimitBody(source: source, monthlyUsd: monthlyUsd), address, cookie)
    case "household_sharing":
      guard let service = ask.string("service"), let enabled = ask.bool("enabled") else { return .refused("This setting card is incomplete.") }
      return await post("/api/v1/household/sharing", HouseholdShareBody(service: service, enabled: enabled), address, cookie)
    case "apple_health":
      guard let enabled = ask.bool("enabled") else { return .refused("This setting card is incomplete.") }
      if enabled {
        return await post("/api/v1/apple-health/config", AppleHealthEnableBody(enabled: true, fitnessFocus: ask.string("fitnessFocus")), address, cookie)
      }
      return await post("/api/v1/apple-health/disconnect", AppleHealthDisconnectCardBody(), address, cookie)
    default:
      return .refused("This version of Botroom can’t apply this setting change.")
    }
  }

  private enum PolicyRevisionResult { case revision(Int), reply(AskReply) }

  private func policyRevision(at address: BotroomAddress, cookie: String) async -> PolicyRevisionResult {
    switch await notifications.sendData("GET", "/api/v1/workspace?transcript=none", body: Optional<EmailEdit>.none, address: address, cookie: cookie, timeout: 10) {
    case .success(let body):
      guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
            let data = root["data"] as? [String: Any],
            let policy = data["policy"] as? [String: Any],
            let rev = JSON.count(policy["revision"]) else {
        return .reply(.refused("Safety isn’t available from this server."))
      }
      return .revision(rev)
    case .failure(.signedOut): return .reply(.signedOut)
    case .failure(.offline), .failure(.refused): return .reply(.notSent)
    case .failure: return .reply(.lost)
    }
  }
}

extension ApprovalAnswerer {
  public func applySettingChangeMutation(_ ask: SettingChangeAsk, profile: ConnectionProfile, cookie: String) async -> AskResult {
    switch await cards.applySettingChange(ask, at: profile.address, cookie: cookie) {
    case .receipt: return AskResult(.settled)
    case .signedOut: return AskResult(.signedOut)
    case .notSent: return AskResult(.failed)
    case .lost: return AskResult(.unknown)
    case .refused(let words): return AskResult(.failed, message: words)
    }
  }

  public func confirmSettingChange(_ card: DecisionCard, chatId: String, readChatId: String? = nil, profile: ConnectionProfile, cookie: String) async -> AskResult {
    var message: String?
    switch await cards.confirmSettingChange(cardId: card.rawId, chatId: chatId, at: profile.address, cookie: cookie) {
    case .receipt(let data):
      if let settled = AskVerdict.receipt(data, card: card, answer: .applySettingChange) { return settled }
    case .signedOut: return AskResult(.signedOut)
    case .notSent: return AskResult(.failed)
    case .lost: break
    case .refused(let words): message = words
    }
    switch await cards.read(chatId: readChatId ?? chatId, at: profile.address, cookie: cookie) {
    case .signedOut: return AskResult(.signedOut)
    case .failed: return message == nil ? AskResult(.unknown) : AskResult(.failed, message: message)
    case .cards(let set):
      guard let now = set.card(card.id) else { return AskResult(.changed) }
      return AskVerdict.reread(now, card: card, answer: .applySettingChange, message: message)
    }
  }
}

extension ApprovalAnswerer {
  public func answer(ask card: DecisionCard, _ answer: CardAnswer, secret: SecretValues? = nil, chatId: String, readChatId: String? = nil, profile: ConnectionProfile, cookie: String) async -> AskResult {
    var message: String?
    switch await cards.send(answer, secret: secret, to: card, chatId: chatId, at: profile.address, cookie: cookie) {
    case .receipt(let data):
      if let settled = AskVerdict.receipt(data, card: card, answer: answer) { return settled }
    case .signedOut: return AskResult(.signedOut)
    case .notSent: return AskResult(.failed)
    case .lost: break
    case .refused(let words): message = words
    }
    switch await cards.read(chatId: readChatId ?? chatId, at: profile.address, cookie: cookie) {
    case .signedOut: return AskResult(.signedOut)
    case .failed: return message == nil ? AskResult(.unknown) : AskResult(.failed, message: message)
    case .cards(let set):
      guard let now = set.card(card.id) else { return AskResult(.changed) }
      return AskVerdict.reread(now, card: card, answer: answer, message: message)
    }
  }
}

enum AskVerdict {
  static func receipt(_ data: Data, card: DecisionCard, answer: CardAnswer) -> AskResult? {
    guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let row = root["data"] as? [String: Any] else { return nil }
    switch answer {
    case .answer, .back, .cancelQuestion:
      guard let now = AskCardParser.question(row), now.id == card.id, landed(answer, now: now, card: card) else { return nil }
      return AskResult(.settled, card: now)
    case .setup:
      guard let now = SetupCardParser.receipt(row), landed(answer, now: now, card: card) else { return nil }
      return AskResult(.settled, card: now)
    case .timezone(let zone):
      guard JSON.string(row["status"]) == "answered", JSON.string(row["timezone"]) == zone else { return nil }
    case .applySettingChange:
      guard JSON.string(row["status"]) == "answered" else { return nil }
    case .cancelTimezone, .cancelSettingChange:
      guard row["cancelled"] as? Bool == true else { return nil }
    case .schedule(let approved):
      guard row["approved"] as? Bool == approved else { return nil }
    case .scheduleChange(let approved):
      guard JSON.string(row["status"]) == (approved ? "applied" : "denied") else { return nil }
    case .keepRule(let keep):
      guard JSON.string(row["id"]) == card.rawId, row["kept"] as? Bool == keep else { return nil }
    case .grant, .alwaysAllow, .goAhead, .dontGoAhead, .narrow, .saveSecret, .useSecret, .cancelSecret:
      guard TrustVerdict.receipt(row, card: card, answer: answer) else { return nil }
    case .saveSkill, .dismissSkill, .policy:
      guard JSON.string(row["id"]) == card.rawId, let status = JSON.string(row["status"]),
            DecisionCard.Status(status) == (answer.choice == .yes ? .approved : .denied) else { return nil }
    }
    return AskResult(.settled)
  }

  static func reread(_ now: DecisionCard, card: DecisionCard, answer: CardAnswer, message: String?) -> AskResult {
    if let verdict = TrustVerdict.reread(now, card: card, answer: answer, message: message) { return verdict }
    if landed(answer, now: now, card: card) { return AskResult(.settled, card: now) }
    guard now.isPending else {
      switch now.status {
      case .expired, .invalidated: return AskResult(.expired)
      default: return AskResult(.changed)
      }
    }
    switch (now.content, card.content) {
    case (.schedule(let latest), _) where latest.hasPassed && answer == .schedule(true): return AskResult(.expired)
    case (.setup, .setup):
      if let message { return AskResult(.failed, message: message) }
      return now.revision == card.revision ? AskResult(.failed) : AskResult(.changed)
    case (.question, .question): return now.fingerprint == card.fingerprint && now.revision == card.revision ? AskResult(.failed, message: message) : AskResult(.changed)
    case (.timezone(let latest), .timezone(let asked)): return message == nil && latest != asked ? AskResult(.changed) : AskResult(.failed, message: message)
    case (.settingChange(let latest), .settingChange(let asked)): return message == nil && latest != asked ? AskResult(.changed) : AskResult(.failed, message: message)
    case (.schedule(let latest), .schedule(let asked)):
      return latest.prompt == asked.prompt && latest.spec == asked.spec ? AskResult(.failed, message: message) : AskResult(.changed)
    case (.scheduleChange(let latest), .scheduleChange(let asked)):
      return latest.changes == asked.changes && latest.canDecide ? AskResult(.failed, message: message) : AskResult(.changed)
    case (.skill(let latest), .skill(let asked)):
      return latest.draft == asked.draft && latest.before == asked.before ? AskResult(.failed, message: message) : AskResult(.changed)
    case (.review, .review), (.sheet, .sheet), (.access, .access), (.secretFill, .secretFill), (.narrow, .narrow):
      let stale = message.map(TrustVerdict.isStale) ?? false
      return now.fingerprint == card.fingerprint && now.revision == card.revision && !stale ? AskResult(.failed, message: message) : AskResult(.changed)
    default: return AskResult(.changed)
    }
  }

  private static func landed(_ answer: CardAnswer, now: DecisionCard, card: DecisionCard) -> Bool {
    switch (answer, now.content, card.content) {
    case (.answer(let text), .question(let latest), .question(let asked)):
      return now.fingerprint == card.fingerprint && now.revision > card.revision && (now.isPending || now.status == .answered)
        && latest.answers.indices.contains(asked.step) && latest.answers[asked.step] == text.trimmingCharacters(in: .whitespacesAndNewlines)
    case (.back, .question(let latest), .question(let asked)):
      return now.isPending && now.fingerprint == card.fingerprint && now.revision == card.revision + 1 && latest.step == max(0, asked.step - 1)
    case (.cancelQuestion, .question, _): return now.status == .cancelled
    case (.setup(let step), .setup(let latest), .setup(let asked)): return step.landed(latest, revision: now.revision, from: asked, at: card.revision)
    case (.timezone(let zone), .timezone(let latest), _): return now.status == .answered && latest.saved == zone
    case (.cancelTimezone, .timezone, _): return now.status == .cancelled
    case (.applySettingChange, .settingChange, _): return now.status == .answered
    case (.cancelSettingChange, .settingChange, _): return now.status == .cancelled
    case (.schedule(let approved), .schedule, _), (.scheduleChange(let approved), .scheduleChange, _): return now.status == (approved ? .approved : .denied)
    case (.saveSkill, .skill, _), (.dismissSkill, .skill, _): return now.status == (answer.choice == .yes ? .approved : .denied)
    case (.keepRule(let keep), .rule, _): return now.status == (keep ? .approved : .denied)
    case (.policy(let allowed), .review, _), (.policy(let allowed), .sheet, _),
         (.policy(let allowed), .access, _), (.policy(let allowed), .secretFill, _): return now.status == (allowed ? .approved : .denied)
    case (.policy(false), .narrow, _): return now.status == .denied
    default: return false
    }
  }
}

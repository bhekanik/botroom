import Foundation

public enum CardsRead: Equatable, Sendable {
  case cards(DecisionCardSet)
  case signedOut
  case failed
}

public struct PolicyCardReceipt: Equatable, Sendable {
  public let status: String
}

public struct EmailEdit: Encodable, Equatable, Sendable {
  public let to: [String]
  public let cc: [String]?
  public let bcc: [String]?
  public let subject: String
  public let body: String

  public init(to: [String], cc: [String]?, bcc: [String]?, subject: String, body: String) {
    self.to = to
    self.cc = cc
    self.bcc = bcc
    self.subject = subject
    self.body = body
  }
}

struct PolicyCardDecisionBody: Encodable {
  let fingerprint: String
  let decision: String
  var emailEdit: EmailEdit? = nil
  var remember: Bool? = nil
  var grant: Bool? = nil
  var expiry: String? = nil
  var scope: String? = nil
  var goal: GoalTerms? = nil

  struct GoalTerms: Encodable {
    let endsInDays: Int
    let spendLimitMicros: Int
  }
}

struct CardsClient: Sendable {
  let notifications: NotificationsClient

  func read(chatId: String, at address: BotroomAddress, cookie: String) async -> CardsRead {
    var components = URLComponents()
    components.path = "/api/v1/workspace"
    components.queryItems = [URLQueryItem(name: "chat", value: chatId), URLQueryItem(name: "transcript", value: "none")]
    switch await notifications.sendData("GET", components.string ?? "/api/v1/workspace", body: Optional<EmailEdit>.none, address: address, cookie: cookie, timeout: 10) {
    case .success(let body):
      guard let set = DecisionCardSet.decode(body) else { return .failed }
      return .cards(set)
    case .failure(.signedOut): return .signedOut
    case .failure: return .failed
    }
  }

  func decide(cardId: String, fingerprint: String, decision: ApprovalAnswer, edit: EmailEdit?, at address: BotroomAddress, cookie: String) async -> Result<PolicyCardReceipt, NotificationsFailure> {
    let body = PolicyCardDecisionBody(fingerprint: fingerprint, decision: decision.rawValue, emailEdit: edit)
    let result = await notifications.sendData("POST", "/api/v1/policy-cards/\(NotificationsClient.segment(cardId))/decision", body: body, address: address, cookie: cookie, timeout: 20)
    return result.flatMap { data in
      guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let card = root["data"] as? [String: Any],
            let status = card["status"] as? String else { return .failure(.notBotroom) }
      return .success(PolicyCardReceipt(status: status))
    }
  }

  func revoke(capabilityId: String, at address: BotroomAddress, cookie: String) async -> Result<Void, NotificationsFailure> {
    await notifications.sendData("POST", "/api/v1/trust/capabilities/\(NotificationsClient.segment(capabilityId))/revoke", body: [String: String](), address: address, cookie: cookie, timeout: 20)
      .map { _ in () }
  }
}

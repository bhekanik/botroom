import Foundation

private struct ChatReadThroughBody: Encodable {
  let chatId: String
  let context: String
  let through: Int
}

extension ApprovalAnswerer {
  public func answerPolicy(
    cardId: String,
    chatId: String,
    decision: ApprovalAnswer,
    profile: ConnectionProfile,
    cookie: String
  ) async -> Outcome {
    switch await cards.read(chatId: chatId, at: profile.address, cookie: cookie) {
    case .signedOut: return .signedOut
    case .failed: return .failed
    case .cards(let set):
      guard let card = set.card(cardId) else { return .changed }
      guard card.isPending else { return .changed }
      return await answer(policyCard: card, decision: decision, chatId: chatId, profile: profile, cookie: cookie)
    }
  }

  public func answerSetting(
    cardId: String,
    chatId: String,
    apply: Bool,
    profile: ConnectionProfile,
    cookie: String
  ) async -> Outcome {
    switch await cards.read(chatId: chatId, at: profile.address, cookie: cookie) {
    case .signedOut: return .signedOut
    case .failed: return .failed
    case .cards(let set):
      guard let card = set.card(cardId) else { return .changed }
      guard card.isPending else { return .changed }
      let choice: CardAnswer = apply ? .applySettingChange : .cancelSettingChange
      return await answer(ask: card, choice, chatId: chatId, profile: profile, cookie: cookie).outcome
    }
  }

  public func reply(
    text: String,
    payload: PushPayload,
    profile: ConnectionProfile,
    cookie: String
  ) async -> Outcome {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let chatId = payload.resolvedChatId, !chatId.isEmpty else { return .failed }
    if let cardId = payload.cardId, cardId.hasPrefix("intent-") {
      switch await cards.read(chatId: chatId, at: profile.address, cookie: cookie) {
      case .signedOut: return .signedOut
      case .failed: return .failed
      case .cards(let set):
        if let card = set.card(cardId), card.isPending {
          return await answer(ask: card, .answer(trimmed), chatId: chatId, profile: profile, cookie: cookie).outcome
        }
      }
    }
    let commands = CommandClient(http: client.http)
    let body = CommandClient.submitBody(operationId: makeOperationId(), text: trimmed)
    switch await commands.submit(profile.address, cookie: cookie, chatId: chatId, body: body) {
    case .accepted: return .settled
    case .signedOut: return .signedOut
    case .offline, .refused, .tooMany: return .failed
    case .unknown: return .unknown
    }
  }

  public func markRead(
    chatId: String,
    profile: ConnectionProfile,
    cookie: String
  ) async -> Outcome {
    var components = URLComponents()
    components.path = "/api/v1/workspace"
    components.queryItems = [
      URLQueryItem(name: "chat", value: chatId),
      URLQueryItem(name: "transcript", value: "none"),
    ]
    let path = components.string ?? "/api/v1/workspace"
    switch await client.sendData("GET", path, body: Optional<String>.none, address: profile.address, cookie: cookie, timeout: Self.readTimeout) {
    case .failure(.signedOut): return .signedOut
    case .failure: return .failed
    case .success(let data):
      guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let payload = root["data"] as? [String: Any],
            let attention = payload["attention"] as? [String: Any],
            let context = attention["context"] as? String else { return .failed }
      let items = attention["items"] as? [[String: Any]] ?? []
      let through = items.reduce(0) { best, item in
        guard (item["chatId"] as? String) == chatId,
              (item["kind"] as? String) == "result",
              let eventId = (item["eventId"] as? NSNumber)?.intValue else { return best }
        return max(best, eventId)
      }
      guard through > 0 else { return .settled }
      let body = ChatReadThroughBody(chatId: chatId, context: context, through: through)
      switch await client.sendData("POST", "/api/v1/attention/read-through", body: body, address: profile.address, cookie: cookie, timeout: Self.readTimeout) {
      case .success: return .settled
      case .failure(.signedOut): return .signedOut
      case .failure: return .failed
      }
    }
  }
}

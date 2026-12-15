import Foundation

extension ApprovalAnswerer {
  public func answer(policyCard card: DecisionCard, decision: ApprovalAnswer, edit: EmailEdit? = nil, chatId: String, profile: ConnectionProfile, cookie: String) async -> Outcome {
    let sent = await cards.decide(cardId: card.rawId, fingerprint: card.fingerprint, decision: decision, edit: edit, at: profile.address, cookie: cookie)
    var definitive = false
    switch sent {
    case .success(let receipt):
      if DecisionCard.Status(receipt.status) == (decision == .allow ? .approved : .denied) { return .settled }
    case .failure(.signedOut):
      return .signedOut
    case .failure(.offline):
      return .failed
    case .failure(.unreachable):
      break
    case .failure:
      definitive = true
    }
    switch await cards.read(chatId: chatId, at: profile.address, cookie: cookie) {
    case .signedOut:
      return .signedOut
    case .failed:
      return definitive ? .failed : .unknown
    case .cards(let set):
      guard let now = set.cards.first(where: { $0.id == card.id }) else { return .changed }
      switch now.status {
      case .approved: return decision == .allow ? .settled : .changed
      case .denied: return decision == .deny ? .settled : .changed
      case .expired, .invalidated, .cancelled: return .expired
      case .pending: return now.fingerprint != card.fingerprint || now.revision != card.revision ? .changed : .failed
      case .answered, .other: return .changed
      }
    }
  }

  public func revoke(capabilityIds: [String], profile: ConnectionProfile, cookie: String) async -> Outcome {
    for id in capabilityIds {
      switch await cards.revoke(capabilityId: id, at: profile.address, cookie: cookie) {
      case .success: continue
      case .failure(.signedOut): return .signedOut
      case .failure(.offline): return .failed
      case .failure(.unreachable): return .unknown
      case .failure: return .failed
      }
    }
    return .settled
  }
}

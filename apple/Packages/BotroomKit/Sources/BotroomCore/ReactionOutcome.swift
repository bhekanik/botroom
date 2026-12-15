import BotroomContract
import Foundation

enum ReactionOutcome: Equatable {
  case confirmed(MessageReference, MessageReactionState)
  case uncertain
  case signedOut
  case rejected(String)

  static func classify(_ reply: ServerReply, for entry: PendingOperation) -> ReactionOutcome {
    switch reply {
    case .ok(let data):
      guard let receipt = try? JSONDecoder().decode(Components.Schemas.ReactionReceiptEnvelope.self, from: data).data,
            receipt.operationId == entry.id,
            let input = try? JSONDecoder().decode(Components.Schemas.ReactionSet.self, from: entry.body),
            receipt.message.target.entryId == input.target.entryId, receipt.message.target.messageIndex == input.target.messageIndex,
            receipt.message.revision >= 0, receipt.acceptedRevision >= 0, receipt.message.reactions.allSatisfy({ $0.count > 0 }) else {
        return .uncertain
      }
      let target = MessageReference(entryId: receipt.message.target.entryId, messageIndex: receipt.message.target.messageIndex)
      return .confirmed(target, MessageReactionState(revision: receipt.message.revision,
        reactions: receipt.message.reactions.map { .init(emoji: $0.emoji, count: $0.count, mine: $0.mine) }))
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      if status >= 500 || code == "outcome_unknown" { return .uncertain }
      return .rejected(message)
    case .authError, .notBotroom: return .uncertain
    }
  }
}

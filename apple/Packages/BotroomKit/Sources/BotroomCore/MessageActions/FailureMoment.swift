public enum FailureMoment: Equatable, Sendable {
  case recovering, current, past

  public static func of(_ message: TranscriptMessage, in messages: [TranscriptMessage], working: Bool) -> FailureMoment {
    guard let at = messages.lastIndex(where: { $0.speaker == .bot && $0.output == nil }), messages[at].id == message.id else { return .past }
    guard working else { return .current }
    let askedSince = messages[(at + 1)...].contains { $0.speaker == .person && ($0.retryOf == nil || $0.editOf != nil) }
    return askedSince ? .past : .recovering
  }
}

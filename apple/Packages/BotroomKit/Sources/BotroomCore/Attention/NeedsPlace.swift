import Foundation

public enum NeedsPlace: Equatable, Sendable {
  case conversation(ConversationAnchor)
  case appConnections
  case models

  public static let words: [String: String] = [
    "approval": "Needs your approval", "policy": "Needs your approval", "intent": "Needs your answer",
    "setting": "Needs a setting from you", "credential": "Needs a credential from you",
    "skill": "Needs you to review a skill", "constraint": "Needs you to decide a rule",
    "schedule": "Needs you to confirm a schedule", "setup": "Needs you to finish setting up",
    "reconnect": "Needs you to sign in to an app again",
    "chatgpt": "Needs you to sign in to ChatGPT again",
  ]

  private static let places: [String: @Sendable (String) -> NeedsPlace?] = [
    "approval": card, "policy": card, "intent": card, "setting": card, "credential": card,
    "skill": card, "constraint": card, "schedule": card,
    "setup": { _ in .conversation(.card(SetupAsk.cardId)) },
    "reconnect": { _ in .appConnections },
    "chatgpt": { _ in .models },
  ]

  public static var kinds: [String] { words.keys.sorted() }

  public static func kind(of target: String) -> String { String(target.split(separator: "-").first ?? "") }

  public init?(target: String) {
    guard let place = Self.places[Self.kind(of: target)]?(target) else { return nil }
    self = place
  }

  private static func card(_ target: String) -> NeedsPlace? { ConversationAnchor(card: target).map(NeedsPlace.conversation) }
}

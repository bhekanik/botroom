import Foundation

public struct ReasonStep: Equatable, Sendable {
  public enum Button: String, Equatable, Sendable, CaseIterable {
    case backup = "Set a backup model", raise = "Raise the limit", signIn = "Sign in again"
    public var settings: String { self == .raise ? "usage" : "models" }
  }
  public struct Billing: Equatable, Sendable { public let label: String; public let url: URL }
  public let text: String
  public let buttons: [Button]
  public let billing: Billing?
}

public enum FailureReasons {
  struct Reason: Sendable {
    let sentence: String
    let step: String?
    let withoutBilling: String?
    let billing: Bool
    let buttons: [ReasonStep.Button]

    init(_ sentence: String, _ step: String? = nil, withoutBilling: String? = nil, billing: Bool = false, buttons: [ReasonStep.Button] = []) {
      self.sentence = sentence; self.step = step; self.withoutBilling = withoutBilling; self.billing = billing; self.buttons = buttons
    }
  }

  public static func knows(_ code: String?) -> Bool { code.map { table[$0] != nil } ?? false }

  static func sentence(_ code: String, provider: String?) -> String {
    (table[code]?.sentence ?? "The model returned an error").replacingOccurrences(of: "{provider}", with: provider ?? "The provider")
  }

  static func step(_ code: String?, provider: String?) -> ReasonStep? {
    guard let reason = code.flatMap({ table[$0] }), let step = reason.step else { return nil }
    let link = reason.billing ? provider.flatMap { billing[$0] } : nil
    return ReasonStep(text: link == nil ? reason.withoutBilling ?? step : step, buttons: reason.buttons, billing: link)
  }

  private static let billing = [
    "openrouter": ReasonStep.Billing(label: "Add OpenRouter credits", url: URL(string: "https://openrouter.ai/settings/credits")!),
    "openai": ReasonStep.Billing(label: "Open OpenAI billing", url: URL(string: "https://platform.openai.com/settings/organization/billing/overview")!),
  ]

  static let table: [String: Reason] = [
    "cancelled": Reason("Stopped"),
    "restart": Reason("Botroom restarted while this was running and could not tell whether the model had started answering, so it did not send it again", "Retry it if you still want an answer."),
    "refusal": Reason("{provider} declined this request", "Change the request, or pick another model."),
    "authentication": Reason("{provider} sign-in expired or is invalid", "Sign in again, or pick another model to keep going.", buttons: [.signIn]),
    "credits": Reason("{provider} credits ran out", "Add credits, or pick another model now.", withoutBilling: "Pick another model now, or add a backup so this switches by itself.", billing: true, buttons: [.backup]),
    "quota": Reason("{provider} usage limit reached", "The limit resets on its own. Pick another model to keep going now.", billing: true, buttons: [.backup]),
    "cap": Reason("Your monthly OpenRouter limit is used up", "Raise it in Usage & limits, or pick a subscription model.", buttons: [.raise, .backup]),
    "overall_cap": Reason("Your overall monthly limit is used up", "Raise it in Usage & limits, or pick a subscription model.", buttons: [.raise, .backup]),
    "not_entitled": Reason("This model isn’t included in your {provider} plan", "Pick another, or check your plan.", buttons: [.backup]),
    "unavailable": Reason("This model isn’t available", "Pick another model to keep going.", buttons: [.backup]),
    "rate_limit": Reason("Rate limited by {provider}", "Try again in a moment, or pick another model."),
    "outage": Reason("{provider} isn’t answering right now", "Try again in a moment, or pick another model."),
    "invalid_request": Reason("The model rejected the request", "Pick another model, or change what you asked."),
    "context": Reason("The conversation is too long for this model", "Pick a model that reads more, or start a new chat."),
    "compaction_degraded": Reason("A summary of earlier messages lost some detail"),
    "unknown": Reason("The model returned an error", "Retry, or pick another model."),
    "not_eligible_computer": Reason("No computer you’ve paired can do this", "Pair a computer that can, or allow it on one you have."),
    "approval_denied": Reason("This wasn’t allowed to run", "Ask again if you want it done."),
    "approval_expired": Reason("The request timed out before anyone answered", "Ask again and answer the card."),
    "blocked_destination": Reason("A site you blocked was in the way", "Allow the site, or ask for another way."),
    "needs_human_login": Reason("Needs you at the keyboard", "Take over the computer, sign in yourself, then hand it back."),
    "secret_unavailable": Reason("A saved secret it needed couldn’t be used", "Check the secret, then ask again."),
    "prerequisite_not_completed": Reason("A step it depended on didn’t finish", "Fix that step first, then try again."),
    "worker_offline": Reason("The computer was offline", "Turn it on and connect it, then try again."),
    "worker_revoked": Reason("The computer was removed while this ran", "Pair it again, then try again."),
    "deadline": Reason("It took longer than allowed", "Try again, or ask for a smaller piece."),
    "dispatch_unconfirmed": Reason("Botroom couldn’t confirm whether it ran", "Check the computer before asking again."),
    "failed": Reason("The computer reported a failure", "Check the details, then try again."),
    "outcome_unknown": Reason("Botroom couldn’t confirm the result arrived", "Check the conversation before asking again."),
  ]
}

public struct DeliveryEnding: Equatable, Sendable {
  public let outcome: String
  let reasonCode: String?
  let failure: String?
  let provider: String?
  public let at: Date?

  init(outcome: String, reasonCode: String?, failure: String? = nil, provider: String? = nil, at: Date? = nil) {
    self.outcome = outcome; self.reasonCode = reasonCode; self.failure = failure; self.provider = provider; self.at = at
  }

  init?(_ value: Any?) {
    guard let row = value as? [String: Any], let outcome = JSON.string(row["outcome"]) else { return nil }
    self.init(outcome: outcome, reasonCode: JSON.string(row["reasonCode"]), failure: JSON.string(row["failure"]),
              provider: JSON.string(row["provider"]), at: JSON.date(row["at"]))
  }

  public static func job(_ code: String) -> DeliveryEnding { DeliveryEnding(outcome: "not_accepted", reasonCode: code) }

  public var unknown: Bool { outcome == "unknown" }
  public var step: ReasonStep? { outcome == "accepted" ? nil : FailureReasons.step(reasonCode, provider: provider) }

  public func words(now: Date = .now) -> String {
    [sentence, when(now: now)].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  public func when(now: Date = .now) -> String {
    let age = LibraryFile.age(at, now: now)
    return age == "now" ? "just now" : age.isEmpty ? "" : "\(age)\u{a0}ago"
  }

  public var sentence: String {
    if outcome == "accepted" { return "Delivered" }
    if let code = reasonCode, FailureReasons.knows(code) { return FailureReasons.sentence(code, provider: provider.map(ModelEntry.providerName)) }
    switch failure {
    case "desk_deleted": return "The conversation it was for no longer exists"
    case "refused": return "Botroom refused to start it"
    case "run_failed": return "The run failed and Botroom has no reason for it"
    default: return "It did not arrive, and Botroom has no reason for it"
    }
  }
}

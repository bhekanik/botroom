import Foundation

public struct ReviewAsk: Equatable, Sendable {
  public enum Kind: String, Sendable { case knowledge, rule, preference }

  public let kind: Kind
  public let exact: String

  init?(payload: [String: Any]) {
    guard let kind = JSON.string(payload["kind"]).flatMap(Kind.init(rawValue:)) else { return nil }
    let subject = switch kind {
    case .knowledge: "content"
    case .rule: "rule"
    case .preference: "change"
    }
    let exact = DecisionCardParser.prettyArguments(payload)
    guard let value = payload[subject] as? [String: Any], !value.isEmpty, !exact.isEmpty else { return nil }
    self.kind = kind
    self.exact = exact
  }

  public var title: String {
    switch kind {
    case .knowledge: "Share this note with the workspace?"
    case .rule: "Save this permission rule?"
    case .preference: "Change this preference?"
    }
  }

  public var help: String {
    switch kind {
    case .knowledge: "Exact note content and revision only. Private source transcripts and previous revisions are not shared. Corrections need a fresh review."
    case .rule: "A proposed standing rule. It adds no new computer capability or sign-in."
    case .preference: "An exact preference change. Not applied yet."
    }
  }

  public var allow: String {
    switch kind {
    case .knowledge: "Share this exact note"
    case .rule: "Save this rule"
    case .preference: "Change it"
    }
  }

  public var deny: String { kind == .preference ? "Don’t change" : "Don’t run" }

  public var settled: String { title.dropLast().lowercased() }
}

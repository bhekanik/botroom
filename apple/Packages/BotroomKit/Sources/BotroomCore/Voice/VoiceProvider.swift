import BotroomContract
import Foundation

public struct VoiceProvider: Equatable, Identifiable, Sendable {
  public enum Kind: String, Sendable { case tts, stt, call }
  public enum State: String, Sendable {
    case ready, offline
    case notSetUp = "not-set-up"
    case comingSoon = "coming-soon"

    public var label: String {
      switch self {
      case .ready: "Ready"
      case .notSetUp: "Not set up"
      case .offline: "Offline"
      case .comingSoon: "Coming soon"
      }
    }
    public var tone: ServiceTone {
      switch self {
      case .ready: .online
      case .offline: .attention
      case .notSetUp, .comingSoon: .off
      }
    }
  }
  public struct Field: Equatable, Identifiable, Sendable {
    public struct Option: Equatable, Identifiable, Sendable {
      public let id: String
      public let label: String
    }
    public let id: String
    public let label: String
    public let help: String?
    public let type: String
    public let options: [Option]
    public let initial: String

    public var isAddress: Bool { type == "url" || type == "ip" }
    public var placeholder: String {
      switch id {
      case "baseUrl": "https://speech.example.com"
      case "reachVia": "100.64.0.1"
      default: ""
      }
    }
  }
  public struct Setup: Equatable, Sendable {
    public let steps: [String]
    public let cost: String
    public let link: URL?
    public let linkLabel: String
  }

  public let id: String
  public let kind: Kind
  public let name: String
  public let price: String
  public let state: State
  public let reason: String?
  public let privacyStatus: String
  public let privacyNote: String
  public let deprecation: String?
  public let languages: String?
  public let caveat: String?
  public let builtIn: Bool
  public let selfHosted: Bool
  public let credential: String?
  public let credentialLabel: String?
  public let tokenHelp: String?
  public let fields: [Field]
  public let setup: Setup
  let config: [String: String]

  public var canChoose: Bool { state == .ready || state == .offline }
  public var label: String { id == "browser" ? "This device" : name }
  public var shortLabel: String { id == "browser" ? label : shortName }
  public var shortName: String { String(name.prefix { $0 != "(" }).trimmingCharacters(in: .whitespaces) }
  public var keyLabel: String { credentialLabel ?? "API key" }
  public var takesFile: Bool { credential == "google-cloud" }

  public var privacy: String {
    switch privacyStatus {
    case "dpa": "Data processing terms published."
    case "no-processor": "No outside processor."
    default: "No public data processing terms."
    }
  }

  init?(_ value: Components.Schemas.Voice.ProvidersPayloadPayload) {
    guard let kind = Kind(rawValue: value.kind) else { return nil }
    self.kind = kind
    id = value.id
    name = value.label
    price = value.price
    state = State(rawValue: value.state) ?? .notSetUp
    reason = value.reason
    privacyStatus = value.privacy.status
    privacyNote = value.privacy.note
    deprecation = value.deprecation
    languages = value.languages
    caveat = value.caveat
    builtIn = value.builtIn
    selfHosted = value.selfHosted
    credential = value.credential
    credentialLabel = value.credentialLabel
    tokenHelp = value.optionalCredential ? value.tokenHelp : nil
    let saved = value.config.additionalProperties
    config = saved
    var seen: Set<String> = []
    fields = value.fields.filter { seen.insert($0.name).inserted }.map { field in
      Field(id: field.name, label: field.label, help: field.help, type: field._type,
            options: (field.options ?? []).map { Field.Option(id: $0.value, label: $0.label) },
            initial: saved[field.name] ?? field._default ?? "")
    }
    setup = Setup(steps: value.setup.steps, cost: value.setup.cost, link: value.setup.keysUrl.flatMap(ServiceLink.https),
                  linkLabel: value.setup.linkLabel ?? (value.selfHosted ? "Open the guide" : "Get a key"))
  }

  public var hasServer: Bool { selfHosted && config["baseUrl"]?.isEmpty == false }
}

extension VoicePreferences {
  public struct Key: Equatable, Sendable {
    public let connected: Bool
    public let readable: Bool
    public let usingHouseholdKey: Bool
    let last4: String?
    var householdCanUse: Bool? = nil

    var saved: SavedKey { SavedKey(connected: connected, readable: readable, last4: last4) }

    public func line(_ label: String) -> String { "\(label) ending \(last4 ?? "····"). Only your requests use it." }
  }
  public struct Cap: Equatable, Sendable {
    let capMicros: Double?
    let spentMicros: Double
    let state: String
  }

  public func key(_ credential: String?) -> Key {
    credential.flatMap { keys[$0] } ?? Key(connected: false, readable: false, usingHouseholdKey: false, last4: nil)
  }

  public func provider(_ id: String) -> VoiceProvider? { providers.first { $0.id == id } }
  public func providers(_ kind: VoiceProvider.Kind) -> [VoiceProvider] { providers.filter { $0.kind == kind } }
  public func chosen(_ kind: VoiceProvider.Kind) -> VoiceProvider? {
    let id = switch kind {
    case .tts: engine
    case .stt: dictation.provider
    case .call: callEngine
    }
    return provider(id).flatMap { $0.kind == kind ? $0 : nil }
  }
  public func isDefault(_ provider: VoiceProvider) -> Bool { chosen(provider.kind)?.id == provider.id }
  public func isFallback(_ provider: VoiceProvider) -> Bool {
    let current = switch provider.kind {
    case .tts: fallback
    case .stt: dictation.fallback
    case .call: callFallback
    }
    return current == provider.id
  }

  public func rowStatus(_ provider: VoiceProvider) -> String {
    if isDefault(provider) { return provider.state == .ready ? "Default" : "Default · \(provider.state.label)" }
    return isFallback(provider) ? "Fallback" : provider.state.label
  }

  public func isSetUp(_ provider: VoiceProvider) -> Bool { provider.selfHosted ? provider.hasServer : key(provider.credential).connected }

  public var speechSpend: (amount: String, help: String, linksUsage: Bool, reached: Bool)? {
    let hasKeys = providers.contains { !$0.selfHosted && $0.credential != nil && key($0.credential).connected }
    guard hasKeys || cap.capMicros != nil || cap.spentMicros > 0 else { return nil }
    let amount = UsageWords.money(cap.spentMicros)
    guard let limit = cap.capMicros.map({ UsageWords.money($0) }) else { return (amount, "No monthly limit. Set one in Usage & limits.", true, false) }
    switch cap.state {
    case "reached":
      return (amount, "Limit of \(limit) reached. Dictation and paid voices stop until next month or a higher limit in Usage & limits. The browser voice and your own servers keep working.", true, true)
    case "warning": return (amount, "Over 80% of your \(limit) limit.", false, false)
    default: return (amount, "Of your \(limit) monthly limit.", false, false)
    }
  }

  public var tool: ToolStatus {
    let call = chosen(.call), tts = chosen(.tts), stt = chosen(.stt)
    func words(_ what: String, _ provider: VoiceProvider?) -> String {
      guard let provider else { return "\(what): none chosen" }
      return provider.state == .ready || provider.state == .notSetUp ? "\(what): \(provider.label)" : "\(what): \(provider.label), \(provider.state.label.lowercased())"
    }
    let ready = (tts?.state == .ready, stt?.state == .ready)
    let value = switch ready {
    case (true, true): "Ready"
    case (false, false): "Not set up"
    case (true, false): "Dictation not set up"
    case (false, true): "Read aloud not set up"
    }
    let prefix = call.map { "\(words("Live calls", $0)). " } ?? ""
    return ToolStatus(value: value, help: "\(prefix)\(words("Read aloud", tts)). \(words("Dictation", stt)).")
  }
}

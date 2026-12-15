import Foundation

public enum WebhookAuthMode: String, CaseIterable, Codable, Equatable, Hashable, Identifiable, Sendable {
  case standardWebhooks = "standard_webhooks"
  case github = "github"
  case stripe = "stripe"
  case linear = "linear"
  case hmacSha256 = "hmac_sha256"
  case sharedSecret = "shared_secret"

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .standardWebhooks: "Standard Webhooks (Svix / Composio)"
    case .github: "GitHub (X-Hub-Signature-256)"
    case .stripe: "Stripe (Stripe-Signature)"
    case .linear: "Linear (Linear-Signature)"
    case .hmacSha256: "HMAC-SHA256 (custom header)"
    case .sharedSecret: "Shared secret header"
    }
  }

  public var shortLabel: String {
    switch self {
    case .standardWebhooks: "Standard Webhooks"
    case .github: "GitHub"
    case .stripe: "Stripe"
    case .linear: "Linear"
    case .hmacSha256: "HMAC-SHA256"
    case .sharedSecret: "Shared secret"
    }
  }

  public var needsCustomHeader: Bool {
    self == .hmacSha256 || self == .sharedSecret
  }
}

public struct WebhookFilterSpec: Codable, Equatable, Sendable {
  public var eventHeader: String?
  public var eventValues: [String]?
  public var jsonField: String?
  public var jsonValues: [String]?
  public var ignoreBotLoops: Bool?

  public init(
    eventHeader: String? = nil,
    eventValues: [String]? = nil,
    jsonField: String? = nil,
    jsonValues: [String]? = nil,
    ignoreBotLoops: Bool? = nil
  ) {
    self.eventHeader = eventHeader
    self.eventValues = eventValues
    self.jsonField = jsonField
    self.jsonValues = jsonValues
    self.ignoreBotLoops = ignoreBotLoops
  }
}

public struct ComposioTriggerField: Codable, Equatable, Identifiable, Sendable {
  public let key: String
  public let label: String
  public let placeholder: String
  public let required: Bool?

  public var id: String { key }
  public var isRequired: Bool { required == true }
}

public struct ComposioTriggerOption: Codable, Equatable, Identifiable, Sendable {
  public let slug: String
  public let app: String
  public let label: String
  public let description: String
  public let connectionId: String
  public let remoteAccountId: String
  public let identity: String?
  public let accountLabel: String
  public let configFields: [ComposioTriggerField]

  public var id: String { "\(connectionId)::\(slug)" }

  public var displayLabel: String {
    let who = (identity?.isEmpty == false ? identity : nil) ?? (accountLabel.isEmpty ? nil : accountLabel)
    if let who { return "\(label) (\(who))" }
    return label
  }
}

public struct WebhookTrigger: Codable, Equatable, Identifiable, Sendable {
  public let id: String
  public let botId: String
  public let chatId: String
  public let label: String
  public let prompt: String
  public let sourceKind: String?
  public let composioSlug: String?
  public let composioConnectionId: String?
  public let composioTriggerId: String?
  public let authMode: String
  public let headerName: String?
  public let filter: WebhookFilterSpec?
  public let debounceSeconds: Int
  public let trustedSource: Bool
  public let enabled: Bool
  public let revision: Int
  public let testCaptureUntil: Double?
  public let lastDeliveryAt: Double?
  public let lastWakeAt: Double?
  public let url: String
  public let publicUrlConfigured: Bool
  public let runsAsYou: Bool
  public let created: Double
  public let updated: Double

  public var isAppTrigger: Bool { sourceKind == "composio" }

  public var parsedAuthMode: WebhookAuthMode {
    WebhookAuthMode(rawValue: authMode) ?? .standardWebhooks
  }

  public func isListening(now: Date = .now) -> Bool {
    guard let until = testCaptureUntil else { return false }
    return until > now.timeIntervalSince1970 * 1000.0
  }

  public func summaryLine(now: Date = .now) -> String {
    var parts: [String] = [
      isAppTrigger ? "App event · \(composioSlug ?? "Composio")" : parsedAuthMode.shortLabel
    ]
    if trustedSource { parts.append("Trusted source") }
    if !enabled {
      parts.append("Paused")
    } else if isListening(now: now) {
      parts.append("Listening for test")
    } else if let last = lastDeliveryAt {
      let when = Date(timeIntervalSince1970: last / 1000.0)
        .formatted(date: .omitted, time: .shortened)
      parts.append("Last hit \(when)")
    }
    return parts.joined(separator: " · ")
  }
}

public struct WebhookDelivery: Codable, Equatable, Identifiable, Sendable {
  public let id: String
  public let triggerId: String
  public let deliveryKey: String
  public let entityKey: String
  public let status: String
  public let httpStatus: Int
  public let headers: [String: String]
  public let payloadPreview: String
  public let payloadJson: String
  public let matchReason: String?
  public let runId: String?
  public let wakeId: String?
  public let error: String?
  public let receivedAt: Double
  public let processAfter: Double?
  public let processedAt: Double?

  public var receivedDate: Date {
    Date(timeIntervalSince1970: receivedAt / 1000.0)
  }

  public var formattedHeaders: String {
    guard let data = try? JSONSerialization.data(withJSONObject: headers, options: [.prettyPrinted, .sortedKeys]),
          let text = String(data: data, encoding: .utf8)
    else { return "{}" }
    return text
  }
}

public struct BotWebhooksSnapshot: Codable, Equatable, Sendable {
  public let webhooks: [WebhookTrigger]
  public let webhookOrigin: String?
  public let composioCatalog: [ComposioTriggerOption]?
  public let composioWebhookUrl: String?
  public let composioWebhookConfigured: Bool?

  public var availableAppTriggers: [ComposioTriggerOption] { composioCatalog ?? [] }
  public var isComposioWebhookConfigured: Bool { composioWebhookConfigured == true }
}

public struct WebhookCreatedResult: Codable, Equatable, Sendable {
  public let webhook: WebhookTrigger
  public let secret: String?
  public let replayed: Bool
}

public struct AppTriggerCreatedResult: Codable, Equatable, Sendable {
  public let webhook: WebhookTrigger
  public let replayed: Bool
}

public struct WebhookSecretRotatedResult: Codable, Equatable, Sendable {
  public let webhook: WebhookTrigger
  public let secret: String
}

public struct WebhookDeliveriesResult: Codable, Equatable, Sendable {
  public let deliveries: [WebhookDelivery]
}

public struct WebhookReplayedResult: Codable, Equatable, Sendable {
  public let delivery: WebhookDelivery
}

public struct WebhookDeletedResult: Codable, Equatable, Sendable {
  public let id: String
  public let deleted: Bool
}

public struct WebhookCreateInput: Encodable, Sendable {
  public let label: String
  public let prompt: String
  public let authMode: String
  public let headerName: String?
  public let filter: WebhookFilterSpec?
  public let debounceSeconds: Int
  public let trustedSource: Bool
  public let confirmed: Bool
  public let requestId: String

  public init(
    label: String,
    prompt: String,
    authMode: WebhookAuthMode,
    headerName: String? = nil,
    filter: WebhookFilterSpec? = nil,
    debounceSeconds: Int = 0,
    trustedSource: Bool = false,
    requestId: String = CommandClient.newOperationId()
  ) {
    self.label = label
    self.prompt = prompt
    self.authMode = authMode.rawValue
    self.headerName = headerName
    self.filter = filter
    self.debounceSeconds = max(0, min(300, debounceSeconds))
    self.trustedSource = trustedSource
    self.confirmed = true
    self.requestId = requestId
  }
}

public struct AppTriggerCreateInput: Encodable, Sendable {
  public let label: String
  public let prompt: String
  public let connectionId: String
  public let slug: String
  public let config: [String: String]?
  public let filter: WebhookFilterSpec?
  public let debounceSeconds: Int
  public let confirmed: Bool
  public let requestId: String

  public init(
    label: String,
    prompt: String,
    connectionId: String,
    slug: String,
    config: [String: String]? = nil,
    filter: WebhookFilterSpec? = nil,
    debounceSeconds: Int = 0,
    requestId: String = CommandClient.newOperationId()
  ) {
    self.label = label
    self.prompt = prompt
    self.connectionId = connectionId
    self.slug = slug
    self.config = config?.isEmpty == false ? config : nil
    self.filter = filter
    self.debounceSeconds = max(0, min(300, debounceSeconds))
    self.confirmed = true
    self.requestId = requestId
  }
}

public struct WebhookEditInput: Encodable, Sendable {
  public let label: String?
  public let prompt: String?
  public let authMode: String?
  public let headerName: String?
  public let filter: WebhookFilterSpec?
  public let clearFilter: Bool
  public let debounceSeconds: Int?
  public let trustedSource: Bool?
  public let expectedRevision: Int?

  private enum CodingKeys: String, CodingKey {
    case label, prompt, authMode, headerName, filter, debounceSeconds, trustedSource, expectedRevision
  }

  public init(
    label: String? = nil,
    prompt: String? = nil,
    authMode: WebhookAuthMode? = nil,
    headerName: String? = nil,
    filter: WebhookFilterSpec? = nil,
    clearFilter: Bool = false,
    debounceSeconds: Int? = nil,
    trustedSource: Bool? = nil,
    expectedRevision: Int? = nil
  ) {
    self.label = label
    self.prompt = prompt
    self.authMode = authMode?.rawValue
    self.headerName = headerName
    self.filter = filter
    self.clearFilter = clearFilter
    self.debounceSeconds = debounceSeconds.map { max(0, min(300, $0)) }
    self.trustedSource = trustedSource
    self.expectedRevision = expectedRevision
  }

  public func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encodeIfPresent(label, forKey: .label)
    try container.encodeIfPresent(prompt, forKey: .prompt)
    try container.encodeIfPresent(authMode, forKey: .authMode)
    try container.encodeIfPresent(headerName, forKey: .headerName)
    if clearFilter {
      try container.encodeNil(forKey: .filter)
    } else {
      try container.encodeIfPresent(filter, forKey: .filter)
    }
    try container.encodeIfPresent(debounceSeconds, forKey: .debounceSeconds)
    try container.encodeIfPresent(trustedSource, forKey: .trustedSource)
    try container.encodeIfPresent(expectedRevision, forKey: .expectedRevision)
  }
}

struct WebhookEnvelope<Payload: Decodable & Sendable>: Decodable, Sendable {
  let data: Payload

  nonisolated static func decode(_ body: Data) -> Payload? {
    try? JSONDecoder().decode(WebhookEnvelope<Payload>.self, from: body).data
  }
}

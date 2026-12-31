import Foundation
import Observation

public struct WhatsAppSettings: Equatable, Sendable, Decodable {
  public let storage: Bool
  public let connected: Bool
  public let status: String
  public let ownerPhone: String?
  public let botPhone: String?
  public let defaultBotId: String?
  public let voiceReplies: String?
  public let followUps: Bool?
  public let qr: String?
  public let pairingCode: String?
  public let pairingMode: String?
  public let lastError: String?
  public let lastConnectedAt: String?
  public let lastMessageAt: String?

  public var isPairing: Bool { status == "pairing" }
  public var isConnecting: Bool { status == "connecting" || status == "reconnecting" }
  public var isTransient: Bool { isPairing || isConnecting }
  public var showsSetupForm: Bool { !connected && !isTransient }

  public var tone: ServiceTone {
    if status == "connected" { return .online }
    if status == "disconnected" { return .off }
    return .attention
  }

  public var heading: String {
    switch status {
    case "connected":
      if let botPhone, !botPhone.isEmpty { return "Connected (\(botPhone))" }
      return "Connected"
    case "pairing":
      return pairingMode == "code" ? "Enter pairing code" : "Scan QR code"
    case "connecting":
      return "Connecting…"
    case "reconnecting":
      return "Reconnecting…"
    case "logged_out":
      return "Logged out"
    case "error":
      return "Needs attention"
    default:
      return "Not connected"
    }
  }

  public var summary: String {
    if status == "connected" {
      if let ownerPhone, !ownerPhone.isEmpty { return "Messages go only to \(ownerPhone)." }
      return "Connected and ready to send."
    }
    if status == "pairing" {
      if let ownerPhone, !ownerPhone.isEmpty { return "Linking bot WhatsApp account. Bots will message \(ownerPhone)." }
      return "Waiting for WhatsApp pairing."
    }
    if status == "connecting" || status == "reconnecting" {
      if let lastError, !lastError.isEmpty { return lastError }
      return "Restoring the WhatsApp connection…"
    }
    if let lastError, !lastError.isEmpty { return lastError }
    return "Link a dedicated WhatsApp account so your bots can message your personal WhatsApp."
  }

  public var rawPairingCode: String? {
    guard let pairingCode else { return nil }
    let clean = pairingCode.filter { $0.isLetter || $0.isNumber }
    return clean.isEmpty ? nil : clean
  }

  public var formattedPairingCode: String? {
    guard let pairingCode else { return nil }
    let trimmed = pairingCode.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let clean = trimmed.filter { $0.isLetter || $0.isNumber }
    guard clean.count == 8 else { return trimmed }
    let split = clean.index(clean.startIndex, offsetBy: 4)
    return "\(clean[..<split])-\(clean[split...])"
  }

  public var connectionWarning: String? {
    guard connected, let lastError else { return nil }
    let trimmed = lastError.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  public var lastConnectedDate: Date? { Self.parseISO8601(lastConnectedAt) }
  public var lastMessageDate: Date? { Self.parseISO8601(lastMessageAt) }

  private static func parseISO8601(_ value: String?) -> Date? {
    guard let value, !value.isEmpty else { return nil }
    if let parsed = try? Date(value, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true).timeZone(separator: .omitted)) {
      return parsed
    }
    return try? Date(value, strategy: .iso8601)
  }

  public var tool: ToolStatus {
    if connected {
      let base = ownerPhone.map { "Messages go only to \($0)." } ?? "Connected and ready to send."
      let help = connectionWarning.map { "\(base) \($0)" } ?? base
      return ToolStatus(value: botPhone ?? "Connected", help: help)
    }
    switch status {
    case "pairing":
      return ToolStatus(value: "Pairing…", help: "Waiting for WhatsApp pairing.")
    case "connecting":
      return ToolStatus(value: "Connecting…", help: lastError ?? "Restoring the WhatsApp connection…")
    case "reconnecting":
      return ToolStatus(value: "Reconnecting…", help: lastError ?? "Restoring the WhatsApp connection…")
    case "logged_out":
      return ToolStatus(value: "Logged out", help: lastError ?? "Link WhatsApp again to keep messaging.")
    case "error":
      return ToolStatus(value: "Needs attention", help: lastError ?? "Check WhatsApp setup.")
    default:
      return ToolStatus(
        value: "Not set up",
        help: "Link a dedicated WhatsApp account so your bots can message your personal WhatsApp."
      )
    }
  }
}

public struct WhatsAppTestReceipt: Equatable, Sendable, Decodable {
  public let status: String
  public let to: String
  public let from: String?
  public let chunks: Int
  public let messageIds: [String]
}

private struct WhatsAppPairBody: Encodable, Sendable {
  let ownerPhone: String
  let mode: String
  let botPhone: String?
}

private struct WhatsAppOwnerPhoneBody: Encodable, Sendable {
  let ownerPhone: String
}

private struct WhatsAppDefaultBotBody: Encodable, Sendable {
  let defaultBotId: String?

  enum CodingKeys: String, CodingKey { case defaultBotId }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(defaultBotId, forKey: .defaultBotId)
  }
}

private struct WhatsAppVoiceRepliesBody: Encodable, Sendable {
  let voiceReplies: String
}

private struct WhatsAppFollowUpsBody: Encodable, Sendable {
  let followUps: Bool
}

private struct WhatsAppDisconnectBody: Encodable, Sendable {
  let logout: Bool
}

@MainActor @Observable
public final class WhatsAppStore {
  public enum Key {
    public static let pair = "pair"
    public static let recipient = "recipient"
    public static let defaultBot = "defaultBot"
    public static let voiceReplies = "voiceReplies"
    public static let followUps = "followUps"
    public static let test = "test"
    public static let disconnect = "disconnect"
  }

  public let page: ServicePage<WhatsAppSettings>
  public var value: WhatsAppSettings? { page.value }
  public private(set) var testSentMessage: String?

  init(_ account: ServiceAccount) {
    page = ServicePage(
      account: account,
      path: "/api/v1/whatsapp",
      unreadable: "Couldn’t load your WhatsApp settings",
      decode: ServiceEnvelope<WhatsAppSettings>.decode
    )
  }

  public func clearTestNotice() {
    testSentMessage = nil
  }

  @discardableResult
  public func pair(ownerPhone: String, mode: String, botPhone: String? = nil) async -> Bool {
    testSentMessage = nil
    let cleanOwner = ownerPhone.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanBot = botPhone?.trimmingCharacters(in: .whitespacesAndNewlines)
    let body = WhatsAppPairBody(
      ownerPhone: cleanOwner,
      mode: mode,
      botPhone: mode == "code" && cleanBot?.isEmpty == false ? cleanBot : nil
    )
    return await page.change(Key.pair, .service("/api/v1/whatsapp/pair", body)) { _, now in
      now.isPairing || now.isConnecting || now.connected
    }
  }

  @discardableResult
  public func updateRecipient(_ ownerPhone: String) async -> Bool {
    testSentMessage = nil
    let clean = ownerPhone.trimmingCharacters(in: .whitespacesAndNewlines)
    let digits = clean.filter(\.isNumber)
    return await page.change(
      Key.recipient,
      .service("/api/v1/whatsapp/recipient", WhatsAppOwnerPhoneBody(ownerPhone: clean))
    ) { _, now in
      guard let saved = now.ownerPhone else { return false }
      return saved == clean || (!digits.isEmpty && saved.filter(\.isNumber) == digits)
    }
  }

  @discardableResult
  public func updateDefaultBot(_ botId: String?) async -> Bool {
    testSentMessage = nil
    let normalized = botId?.trimmingCharacters(in: .whitespacesAndNewlines)
    let target = normalized?.isEmpty == false ? normalized : nil
    return await page.change(
      Key.defaultBot,
      .service("/api/v1/whatsapp/recipient", WhatsAppDefaultBotBody(defaultBotId: target))
    ) { _, now in
      now.defaultBotId == target
    }
  }

  @discardableResult
  public func updateVoiceReplies(_ choice: String) async -> Bool {
    testSentMessage = nil
    return await page.change(
      Key.voiceReplies,
      .service("/api/v1/whatsapp/recipient", WhatsAppVoiceRepliesBody(voiceReplies: choice))
    ) { _, now in
      now.voiceReplies == choice
    }
  }

  @discardableResult
  public func updateFollowUps(_ enabled: Bool) async -> Bool {
    testSentMessage = nil
    return await page.change(
      Key.followUps,
      .service("/api/v1/whatsapp/recipient", WhatsAppFollowUpsBody(followUps: enabled))
    ) { _, now in
      now.followUps == enabled
    }
  }

  @discardableResult
  public func sendTest() async -> Bool {
    testSentMessage = nil
    let result = await page.change(
      Key.test,
      .service("/api/v1/whatsapp/test"),
      decode: ServiceEnvelope<WhatsAppTestReceipt>.decode,
      adopt: { _ in nil }
    ) { before, now in
      now.lastMessageAt != nil && now.lastMessageAt != before.lastMessageAt
    }
    guard let result else { return false }
    if let receipt = result.receipt {
      testSentMessage = "Test message sent to \(receipt.to)."
    } else if let ownerPhone = value?.ownerPhone {
      testSentMessage = "Test message sent to \(ownerPhone)."
    } else {
      testSentMessage = "Test message sent."
    }
    return true
  }

  @discardableResult
  public func disconnect(logout: Bool = true) async -> Bool {
    testSentMessage = nil
    return await page.change(
      Key.disconnect,
      .service("/api/v1/whatsapp/disconnect", WhatsAppDisconnectBody(logout: logout))
    ) { _, now in
      !now.connected && !now.isPairing && !now.isConnecting
    }
  }
}

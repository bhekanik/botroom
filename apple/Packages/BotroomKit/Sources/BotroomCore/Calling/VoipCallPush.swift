import CryptoKit
import Foundation

public struct VoipCallPush: Equatable, Sendable {
  public static let supportedVersion = 1

  public let version: Int
  public let callId: String
  public let botName: String
  public let expiresAt: Date
  public let ringReceipt: String?

  public init(version: Int = supportedVersion, callId: String, botName: String, expiresAt: Date, ringReceipt: String? = nil) {
    self.version = version
    self.callId = callId
    self.botName = botName
    self.expiresAt = expiresAt
    self.ringReceipt = ringReceipt
  }

  public static func decode(payload: [AnyHashable: Any]) -> VoipCallPush? {
    let version = (payload["v"] as? NSNumber)?.intValue
    guard version == supportedVersion else { return nil }
    guard let callId = payload["callId"] as? String, !callId.isEmpty, callId.count <= 128 else { return nil }
    guard let rawName = payload["botName"] as? String else { return nil }
    let botName = String(rawName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
    guard !botName.isEmpty else { return nil }
    guard let expiresMs = (payload["expiresAt"] as? NSNumber)?.doubleValue, expiresMs.isFinite, expiresMs > 0 else {
      return nil
    }
    let rawReceipt = (payload["ringReceipt"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let ringReceipt = (rawReceipt?.isEmpty == false && (rawReceipt?.count ?? 0) <= 128) ? rawReceipt : nil
    return VoipCallPush(
      version: supportedVersion,
      callId: callId,
      botName: botName,
      expiresAt: Date(timeIntervalSince1970: expiresMs / 1000.0),
      ringReceipt: ringReceipt
    )
  }
}

public enum CallUUID {
  private static let namespaceBytes: [UInt8] = [
    0x6b, 0xa7, 0xb8, 0x11, 0x9d, 0xad, 0x11, 0xd1,
    0x80, 0xb4, 0x00, 0xc0, 0x4f, 0xd4, 0x30, 0xc8,
  ]

  public static func from(callId: String) -> UUID {
    var data = Data(namespaceBytes)
    data.append(Data("botroom:call:\(callId)".utf8))
    let digest = Array(Insecure.SHA1.hash(data: data))
    var bytes = Array(digest.prefix(16))
    bytes[6] = (bytes[6] & 0x0f) | 0x50
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    return UUID(uuid: (
      bytes[0], bytes[1], bytes[2], bytes[3],
      bytes[4], bytes[5], bytes[6], bytes[7],
      bytes[8], bytes[9], bytes[10], bytes[11],
      bytes[12], bytes[13], bytes[14], bytes[15]
    ))
  }
}

public enum CallHandle {
  public static func opaque(botId: String) -> String {
    let digest = SHA256.hash(data: Data(botId.utf8))
    let base64url = Data(digest)
      .base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
    return "bot:\(base64url.prefix(22))"
  }
}

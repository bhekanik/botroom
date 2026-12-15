import Foundation

public struct DraftAttachment: Codable, Sendable, Identifiable, Hashable {
  public enum State: String, Codable, Sendable { case waiting, uploading, ready, failed }

  public let id: String
  public internal(set) var attachmentId: String
  public let name: String
  public let mime: String
  public let byteCount: Int
  public let resized: Bool
  public internal(set) var state: State
  public internal(set) var problem: AttachmentProblem?
  public internal(set) var truncated = false
  public internal(set) var chatId: String?
  public internal(set) var expires: Date?

  public var isPhoto: Bool { AttachmentLimits.photoTypes.contains(mime) }

  init(id: String, attachmentId: String, prepared: PreparedAttachment, state: State = .waiting) {
    self.id = id
    self.attachmentId = attachmentId
    self.name = prepared.name
    self.mime = prepared.mime
    self.byteCount = prepared.data.count
    self.resized = prepared.resized
    self.state = state
  }

  static let expiryMargin: TimeInterval = 300

  func isStale(chatId current: String?, now: Date) -> Bool {
    guard state == .ready else { return false }
    if let expires, expires.timeIntervalSince(now) < Self.expiryMargin { return true }
    return current != nil && chatId != current
  }

  public var message: MessageAttachment {
    MessageAttachment(id: attachmentId, name: name, mime: mime, bytes: byteCount, status: "linked")
  }
}

public struct MessageAttachment: Codable, Sendable, Identifiable, Hashable {
  public let id: String
  public let name: String
  public let mime: String
  public let bytes: Int
  public let status: String

  public init(id: String, name: String, mime: String, bytes: Int, status: String) {
    self.id = id
    self.name = name
    self.mime = mime
    self.bytes = bytes
    self.status = status
  }

  public var isPhoto: Bool { AttachmentLimits.photoTypes.contains(mime) }
  public var isAvailable: Bool { status == "ready" || status == "linked" }
}

public enum AttachmentProblem: Error, Codable, Sendable, Hashable {
  case tooMany
  case folder
  case empty(name: String)
  case fileTooLarge(name: String)
  case textTooLarge(name: String)
  case notPlainText(name: String)
  case unreadable(name: String)
  case notSaved
  case couldntUpload
  case refused(String)
}

public enum AttachmentLimits {
  public static let count = 4
  public static let photoBytes = 4 * 1024 * 1024
  public static let photoPixels = 16_000_000
  public static let photoSide = 16_000
  public static let textBytes = 256 * 1024
  public static let fileBytes = 25 * 1024 * 1024
  public static let sourcePhotoBytes = 200 * 1024 * 1024
  public static let nameLength = 160
  public static let photoTypes: Set<String> = ["image/png", "image/jpeg"]
}

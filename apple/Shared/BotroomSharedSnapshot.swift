import Foundation
import os

public nonisolated enum BotroomAppGroup {
  public static let identifier = "group.xyz.planetaryescape.Botroom"
  fileprivate static let logger = Logger(subsystem: "xyz.planetaryescape.Botroom", category: "shared-store")

  public static var containerURL: URL {
    if let shared = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier) {
      return shared
    }
    return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("BotroomShared", isDirectory: true)
  }

  fileprivate static var writeOptions: Data.WritingOptions {
    #if os(iOS) || os(watchOS)
    return [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
    #else
    return [.atomic]
    #endif
  }

  fileprivate static func ensureProtectedDirectory(_ url: URL) {
    do {
      try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      var mutable = url
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try mutable.setResourceValues(values)
    } catch {
      logger.error("Could not prepare shared directory: \(String(describing: error), privacy: .public)")
    }
  }
}

public nonisolated struct SharedBotSummary: Codable, Equatable, Hashable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let chatId: String?
  public let pinned: Bool
  public let state: String
  public let statusLabel: String?
  public let preview: String?
  public let needsYou: Bool
  public let unreadCount: Int

  public init(
    id: String,
    name: String,
    chatId: String?,
    pinned: Bool,
    state: String,
    statusLabel: String?,
    preview: String?,
    needsYou: Bool,
    unreadCount: Int
  ) {
    self.id = id
    self.name = name
    self.chatId = chatId
    self.pinned = pinned
    self.state = state
    self.statusLabel = statusLabel
    self.preview = preview
    self.needsYou = needsYou
    self.unreadCount = unreadCount
  }
}

public nonisolated struct SharedWaitingItem: Codable, Equatable, Hashable, Identifiable, Sendable {
  public let id: String
  public let botId: String
  public let botName: String
  public let chatId: String
  public let cardId: String?
  public let body: String
  public let kind: String
  public let at: Date?

  public init(
    id: String,
    botId: String,
    botName: String,
    chatId: String,
    cardId: String?,
    body: String,
    kind: String,
    at: Date?
  ) {
    self.id = id
    self.botId = botId
    self.botName = botName
    self.chatId = chatId
    self.cardId = cardId
    self.body = body
    self.kind = kind
    self.at = at
  }
}

public nonisolated struct BotroomSharedSnapshot: Codable, Equatable, Sendable {
  public var signedIn: Bool
  public var partition: String?
  public var updatedAt: Date
  public var attentionCount: Int
  public var bots: [SharedBotSummary]
  public var waiting: [SharedWaitingItem]

  public init(
    signedIn: Bool = false,
    partition: String? = nil,
    updatedAt: Date = Date(),
    attentionCount: Int = 0,
    bots: [SharedBotSummary] = [],
    waiting: [SharedWaitingItem] = []
  ) {
    self.signedIn = signedIn
    self.partition = partition
    self.updatedAt = updatedAt
    self.attentionCount = attentionCount
    self.bots = bots
    self.waiting = waiting
  }

  private static var fileURL: URL {
    BotroomAppGroup.containerURL.appendingPathComponent("shared-snapshot.json")
  }

  public static func load() -> BotroomSharedSnapshot {
    guard FileManager.default.fileExists(atPath: fileURL.path) else {
      return BotroomSharedSnapshot()
    }
    do {
      let data = try Data(contentsOf: fileURL)
      return try JSONDecoder().decode(BotroomSharedSnapshot.self, from: data)
    } catch {
      BotroomAppGroup.logger.error("Could not load shared snapshot: \(String(describing: error), privacy: .public)")
      return BotroomSharedSnapshot()
    }
  }

  public static func save(_ snapshot: BotroomSharedSnapshot) {
    let dir = fileURL.deletingLastPathComponent()
    BotroomAppGroup.ensureProtectedDirectory(dir)
    do {
      let data = try JSONEncoder().encode(snapshot)
      try data.write(to: fileURL, options: BotroomAppGroup.writeOptions)
    } catch {
      BotroomAppGroup.logger.error("Could not save shared snapshot: \(String(describing: error), privacy: .public)")
    }
  }
}

public nonisolated struct BotroomFocusFilterState: Codable, Equatable, Sendable {
  public var urgentOnly: Bool
  public var allowedBotNames: [String]
  public var updatedAt: Date

  public init(urgentOnly: Bool = false, allowedBotNames: [String] = [], updatedAt: Date = Date()) {
    self.urgentOnly = urgentOnly
    self.allowedBotNames = allowedBotNames
    self.updatedAt = updatedAt
  }

  private static var fileURL: URL {
    BotroomAppGroup.containerURL.appendingPathComponent("focus-filter.json")
  }

  public static func load() -> BotroomFocusFilterState {
    guard FileManager.default.fileExists(atPath: fileURL.path) else {
      return BotroomFocusFilterState()
    }
    do {
      let data = try Data(contentsOf: fileURL)
      return try JSONDecoder().decode(BotroomFocusFilterState.self, from: data)
    } catch {
      BotroomAppGroup.logger.error("Could not load focus filter: \(String(describing: error), privacy: .public)")
      return BotroomFocusFilterState()
    }
  }

  public static func save(_ state: BotroomFocusFilterState) {
    let dir = fileURL.deletingLastPathComponent()
    BotroomAppGroup.ensureProtectedDirectory(dir)
    do {
      let data = try JSONEncoder().encode(state)
      try data.write(to: fileURL, options: BotroomAppGroup.writeOptions)
    } catch {
      BotroomAppGroup.logger.error("Could not save focus filter: \(String(describing: error), privacy: .public)")
    }
  }
}

public nonisolated struct SharedDropAttachment: Codable, Equatable, Sendable {
  public let fileName: String
  public let mimeType: String
  public let storedName: String

  public var uploadId: String? {
    guard (storedName as NSString).lastPathComponent == storedName else { return nil }
    let stem = (storedName as NSString).deletingPathExtension
    return UUID(uuidString: stem)?.uuidString.lowercased()
  }

  public init(fileName: String, mimeType: String, storedName: String) {
    self.fileName = fileName
    self.mimeType = mimeType
    self.storedName = storedName
  }
}

public nonisolated struct SharedDropItem: Codable, Equatable, Identifiable, Sendable {
  public let id: String
  public let partition: String?
  public let botId: String?
  public let botName: String?
  public let chatId: String?
  public let text: String
  public let url: String?
  public let attachments: [SharedDropAttachment]
  public let createdAt: Date

  public init(
    id: String = UUID().uuidString.lowercased(),
    partition: String,
    botId: String?,
    botName: String?,
    chatId: String?,
    text: String,
    url: String? = nil,
    attachments: [SharedDropAttachment] = [],
    createdAt: Date = Date()
  ) {
    self.id = id
    self.partition = partition
    self.botId = botId
    self.botName = botName
    self.chatId = chatId
    self.text = text
    self.url = url
    self.attachments = attachments
    self.createdAt = createdAt
  }

  public func destination(in partition: String, bots: Set<String>) -> String? {
    guard self.partition == partition, let botId, bots.contains(botId) else { return nil }
    return botId
  }

  public var composedMessage: String {
    let cleanText = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanURL = url?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if !cleanText.isEmpty && !cleanURL.isEmpty {
      if cleanText.contains(cleanURL) { return cleanText }
      return "\(cleanText)\n\n\(cleanURL)"
    }
    if !cleanText.isEmpty { return cleanText }
    if !cleanURL.isEmpty { return cleanURL }
    if let first = attachments.first { return "Shared \(first.fileName)" }
    return ""
  }
}

public nonisolated enum SharedDropStore {
  public static let maxFileBytes = 25 * 1024 * 1024
  public static let maxAttachments = 4

  enum FileProblem: Error { case unreadable, tooLarge }

  static func readFile(at url: URL, limit: Int = maxFileBytes) throws -> Data {
    guard url.isFileURL else { throw FileProblem.unreadable }
    let values = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
    guard values.isRegularFile == true, let size = values.fileSize, size > 0 else { throw FileProblem.unreadable }
    guard size <= limit else { throw FileProblem.tooLarge }
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    guard let data = try handle.read(upToCount: size + 1), data.count == size else { throw FileProblem.unreadable }
    return data
  }

  public static var directoryURL: URL {
    BotroomAppGroup.containerURL.appendingPathComponent("ShareInbox", isDirectory: true)
  }

  public static func saveAttachmentData(_ data: Data, fileName: String, mimeType: String) -> SharedDropAttachment? {
    guard !data.isEmpty, data.count <= maxFileBytes else { return nil }
    BotroomAppGroup.ensureProtectedDirectory(directoryURL)
    let ext = (fileName as NSString).pathExtension
    let storedName = ext.isEmpty ? UUID().uuidString.lowercased() : "\(UUID().uuidString.lowercased()).\(ext)"
    let target = directoryURL.appendingPathComponent(storedName)
    do {
      try data.write(to: target, options: BotroomAppGroup.writeOptions)
      return SharedDropAttachment(fileName: fileName, mimeType: mimeType, storedName: storedName)
    } catch {
      BotroomAppGroup.logger.error("Could not store shared attachment: \(String(describing: error), privacy: .public)")
      return nil
    }
  }

  public static func attachmentURL(for attachment: SharedDropAttachment) -> URL {
    directoryURL.appendingPathComponent(attachment.storedName)
  }

  @discardableResult
  public static func enqueue(_ item: SharedDropItem) -> Bool {
    guard item.attachments.count <= maxAttachments else { return false }
    BotroomAppGroup.ensureProtectedDirectory(directoryURL)
    let file = directoryURL.appendingPathComponent("drop-\(item.id).json")
    do {
      let data = try JSONEncoder().encode(item)
      try data.write(to: file, options: BotroomAppGroup.writeOptions)
      return true
    } catch {
      BotroomAppGroup.logger.error("Could not enqueue shared drop: \(String(describing: error), privacy: .public)")
      return false
    }
  }

  public static func loadAll() -> [SharedDropItem] {
    let urls = (try? FileManager.default.contentsOfDirectory(at: directoryURL, includingPropertiesForKeys: nil)) ?? []
    return urls
      .filter { $0.lastPathComponent.hasPrefix("drop-") && $0.pathExtension == "json" }
      .compactMap { url in
        do {
          let data = try Data(contentsOf: url)
          return try JSONDecoder().decode(SharedDropItem.self, from: data)
        } catch {
          BotroomAppGroup.logger.error("Could not read shared drop: \(String(describing: error), privacy: .public)")
          return nil
        }
      }
      .sorted { $0.createdAt < $1.createdAt }
  }

  public static func remove(_ item: SharedDropItem) {
    let file = directoryURL.appendingPathComponent("drop-\(item.id).json")
    try? FileManager.default.removeItem(at: file)
    for attachment in item.attachments {
      try? FileManager.default.removeItem(at: attachmentURL(for: attachment))
    }
  }
}

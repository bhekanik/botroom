import BotroomContract
import Foundation

public struct PendingOperation: Codable, Sendable, Identifiable, Equatable {
  public enum Kind: String, Codable, Sendable { case chatSubmit, runStop, chatRetry, messageReaction, groupMessageReaction }
  public enum State: String, Codable, Sendable {
    case recorded
    case sent
    case accepted
    case unknown
    case notAccepted
    case settled
  }

  public var id: String
  public var kind: Kind
  public var target: String
  public var body: Data
  public var createdAt: Date
  public var lastAttemptAt: Date?
  public var state: State
  public var botId: String?
  public var thread: String?
  public var runId: String?
  public var errorCode: String?
  public var sourceEntryId: String?
  public var replyPreview: QuotedMessage?
  public var attachments: [DraftAttachment]?

  public init(id: String, kind: Kind, target: String, body: Data, createdAt: Date = .now, state: State = .recorded, botId: String? = nil, thread: String? = nil) {
    self.id = id
    self.kind = kind
    self.target = target
    self.body = body
    self.createdAt = createdAt
    self.state = state
    self.botId = botId
    self.thread = thread
  }

  func belongs(botId: String, thread: String?) -> Bool { self.botId == botId && self.thread == thread }

  public var text: String? {
    guard kind == .chatSubmit else { return nil }
    return (try? JSONDecoder().decode(Components.Schemas.SubmitMessage.self, from: body))?.text
  }
}

public struct CommandLedger: Sendable {
  struct File: Codable { var v = 1; var operations: [PendingOperation] }
  private let url: URL

  public init(partition: String, base: URL? = nil) {
    let root = base ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "Botroom/accounts", directoryHint: .isDirectory)
    url = root.appending(path: "\(partition)/operations.json")
  }

  public func load(now: Date = .now) -> [PendingOperation] {
    guard let data = try? Data(contentsOf: url), let file = try? JSONDecoder().decode(File.self, from: data) else { return [] }
    return file.operations.filter { entry in
      let age = now.timeIntervalSince(entry.createdAt)
      return age < 30 * 86_400 && !(entry.state == .settled && age > 7 * 86_400)
    }
  }

  public func upsert(_ entry: PendingOperation) throws {
    if FileManager.default.fileExists(atPath: url.path) {
      _ = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
    }
    var all = load()
    if let index = all.firstIndex(where: { $0.id == entry.id }) { all[index] = entry } else { all.append(entry) }
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try JSONEncoder().encode(File(operations: all)).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  public func entry(_ id: String) -> PendingOperation? { load().first { $0.id == id } }
}

public struct DraftStore: Sendable {
  struct Draft: Codable {
    var v = 1
    var botId: String
    var text: String
    var updatedAt: Date
    var restoredFromOperationId: String?
    var replyTo: QuotedMessage?
    var attachments: [DraftAttachment]?
  }
  private let folder: URL

  public init(partition: String, base: URL? = nil) {
    let root = base ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "Botroom/accounts", directoryHint: .isDirectory)
    folder = root.appending(path: "\(partition)/drafts", directoryHint: .isDirectory)
  }

  public func load(botId: String) -> String {
    loadDraft(botId: botId)?.text ?? ""
  }

  func loadDraft(botId: String) -> Draft? {
    guard let data = try? Data(contentsOf: file(botId)) else { return nil }
    return try? JSONDecoder().decode(Draft.self, from: data)
  }

  @discardableResult
  public func save(_ text: String, botId: String, restoredFromOperationId: String? = nil, replyTo: QuotedMessage? = nil, attachments: [DraftAttachment] = []) -> Bool {
    do {
      if text.isEmpty && replyTo == nil && attachments.isEmpty {
        if FileManager.default.fileExists(atPath: file(botId).path) { try FileManager.default.removeItem(at: file(botId)) }
      } else {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try JSONEncoder().encode(Draft(botId: botId, text: text, updatedAt: .now, restoredFromOperationId: restoredFromOperationId, replyTo: replyTo,
                                       attachments: attachments.isEmpty ? nil : attachments))
          .write(to: file(botId), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      }
      return true
    } catch { return false }
  }

  private func file(_ botId: String) -> URL {
    folder.appending(path: botId.utf8.map { String(format: "%02x", $0) }.joined() + ".json")
  }
}

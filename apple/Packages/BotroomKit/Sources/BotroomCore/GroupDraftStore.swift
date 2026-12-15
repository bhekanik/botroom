import BotroomContract
import Foundation

public struct GroupPendingPost: Codable, Equatable, Sendable {
  public enum State: String, Codable, Sendable { case recorded, sent, unknown, refused, accepted }
  public let operationId: String
  public let body: Data
  public var state: State
  public var receipt: GroupPostReceipt?
  public var spoken: String?
}

struct GroupDraft: Codable, Equatable, Sendable {
  var version = 1
  let groupId: String
  var text = ""
  var addressed: [String] = []
  var pending: GroupPendingPost?
  var replyTo: QuotedMessage?
}

struct GroupDraftStore: Sendable {
  private let folder: URL

  init(partition: String, base: URL? = nil) {
    let root = base ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "Botroom/accounts", directoryHint: .isDirectory)
    folder = root.appending(path: "\(partition)/groups", directoryHint: .isDirectory)
  }

  func load(groupId: String) throws -> GroupDraft? {
    let url = file(groupId)
    guard FileManager.default.fileExists(atPath: url.path) else { return nil }
    let draft = try JSONDecoder().decode(GroupDraft.self, from: Data(contentsOf: url))
    guard draft.version == 1, draft.groupId == groupId else { throw CocoaError(.coderReadCorrupt) }
    if let pending = draft.pending {
      let body = try JSONDecoder().decode(GroupMessageBody.self, from: pending.body)
      guard !pending.operationId.isEmpty, body.operationId == pending.operationId,
            body.replyTo == draft.replyTo?.target,
            pending.state != .accepted || (pending.receipt?.id ?? 0) > 0 else { throw CocoaError(.coderReadCorrupt) }
    }
    return draft
  }

  func save(_ draft: GroupDraft) throws {
    _ = try load(groupId: draft.groupId)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var directory = folder
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try directory.setResourceValues(values)
    try JSONEncoder().encode(draft).write(to: file(draft.groupId), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  private func file(_ groupId: String) -> URL {
    folder.appending(path: groupId.utf8.map { String(format: "%02x", $0) }.joined() + ".json")
  }
}

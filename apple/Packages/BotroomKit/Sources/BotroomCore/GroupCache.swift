import CryptoKit
import Foundation

struct GroupCache: Sendable {
  private let directory: URL
  init(directory: URL) { self.directory = directory }

  private struct SavedBot: Codable { let id: String; let name: String; let face: FaceRecord? }
  private struct Directory: Codable { var version = 1; let groups: [GroupSummary]; let bots: [SavedBot] }
  private struct History: Codable { var version = 1; let conversation: GroupConversation }

  func loadDirectory() -> GroupDirectory? {
    guard let data = try? Data(contentsOf: directory.appending(path: "directory.json")),
          let saved = try? JSONDecoder().decode(Directory.self, from: data), saved.version == 1 else { return nil }
    return GroupDirectory(groups: saved.groups, bots: saved.bots.map { RosterBot(id: $0.id, name: $0.name, face: $0.face) })
  }

  @discardableResult func saveDirectory(_ value: GroupDirectory) -> Bool {
    write(Directory(groups: value.groups, bots: value.bots.map { SavedBot(id: $0.id, name: $0.name, face: $0.face) }),
          to: directory.appending(path: "directory.json"))
  }

  func load(groupId: String) -> GroupConversation? {
    guard let data = try? Data(contentsOf: file(groupId)),
          let saved = try? JSONDecoder().decode(History.self, from: data), saved.version == 1,
          saved.conversation.group.id == groupId, let window = saved.conversation.window,
          saved.conversation.entryIds.count <= 150,
          Set(saved.conversation.entryIds).count == saved.conversation.entryIds.count,
          window.start >= 0, window.start + saved.conversation.entryIds.count <= window.total,
          window.firstId == saved.conversation.entryIds.first, window.lastId == saved.conversation.entryIds.last else { return nil }
    try? FileManager.default.setAttributes([.modificationDate: Date.now], ofItemAtPath: file(groupId).path)
    return saved.conversation
  }

  @discardableResult func save(_ value: GroupConversation) -> Bool {
    guard let window = value.window else { return false }
    let ids = Array(value.entryIds.suffix(150))
    let kept = Set(ids)
    let start = window.start + value.entryIds.count - ids.count
    let bounded = GroupConversation(group: value.group, entryIds: ids, items: value.items.filter { kept.contains($0.id) },
      window: .init(start: start, total: window.total, firstId: ids.first, lastId: ids.last,
                    hasEarlier: start > 0, hasLater: start + ids.count < window.total),
      status: [], queued: [], retry: [], readThrough: 0, unknownKinds: value.unknownKinds)
    do {
      let others = try files().filter { $0 != file(value.group.id) }.sorted { modified($0) > modified($1) }
      for old in others.dropFirst(9) { try FileManager.default.removeItem(at: old) }
    } catch { return false }
    return write(History(conversation: bounded), to: file(value.group.id))
  }

  @discardableResult func retain(groupIds: Set<String>) -> Bool {
    let names = Set(groupIds.map { file($0).lastPathComponent })
    do {
      for old in try files() where !names.contains(old.lastPathComponent) { try FileManager.default.removeItem(at: old) }
      return true
    } catch { return false }
  }

  func wipe() { try? FileManager.default.removeItem(at: directory) }

  private func write(_ value: some Encodable, to file: URL) -> Bool {
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      var folder = directory
      var values = URLResourceValues(); values.isExcludedFromBackup = true
      try folder.setResourceValues(values)
      try JSONEncoder().encode(value).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch { return false }
  }

  private func file(_ id: String) -> URL {
    directory.appending(path: SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined() + ".json")
  }
  private func files() throws -> [URL] {
    guard FileManager.default.fileExists(atPath: directory.path) else { return [] }
    return try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey], options: [.skipsHiddenFiles])
      .filter { $0.pathExtension == "json" && $0.lastPathComponent != "directory.json" }
  }
  private func modified(_ file: URL) -> Date {
    (try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
  }
}

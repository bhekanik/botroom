import Foundation

struct AttachmentFiles: Sendable {
  private let folder: URL

  init(partition: String, botId: String, base: URL? = nil) {
    let root = base ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "Botroom/accounts", directoryHint: .isDirectory)
    let key = botId.utf8.map { String(format: "%02x", $0) }.joined()
    folder = root.appending(path: "\(partition)/drafts/\(key).files", directoryHint: .isDirectory)
  }

  func url(_ id: String) -> URL { folder.appending(path: id) }

  func write(_ data: Data, id: String) throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try data.write(to: url(id), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  func read(_ id: String) -> Data? { try? Data(contentsOf: url(id)) }

  func remove(_ id: String) { try? FileManager.default.removeItem(at: url(id)) }

  func sweep(keeping ids: Set<String>) {
    let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
    for name in names where !ids.contains(name) { remove(name) }
  }
}

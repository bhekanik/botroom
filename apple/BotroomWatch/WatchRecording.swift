import Foundation

nonisolated struct WatchRecording: Codable, Identifiable, Sendable {
  let id: UUID
  let startedAt: Date
  let duration: TimeInterval
  let botId: String?

  var audioURL: URL { Self.directory.appendingPathComponent(id.uuidString).appendingPathExtension("m4a") }
  var metadataURL: URL { Self.directory.appendingPathComponent(id.uuidString).appendingPathExtension("json") }

  static var directory: URL {
    URL.applicationSupportDirectory.appendingPathComponent("BotroomWatchRecordings", isDirectory: true)
  }

  static func ensureDirectory() throws {
    var url = Self.directory
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
  }

  static func loadPending() -> [Self] {
    let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
    return files.filter { $0.pathExtension == "json" }.compactMap { url in
      guard let data = try? Data(contentsOf: url),
            let item = try? JSONDecoder().decode(Self.self, from: data),
            FileManager.default.fileExists(atPath: item.audioURL.path) else { return nil }
      return item
    }.sorted { $0.startedAt < $1.startedAt }
  }

  func save() throws {
    try Self.ensureDirectory()
    try JSONEncoder().encode(self).write(to: metadataURL, options: [.atomic, .completeFileProtectionUnlessOpen])
    try FileManager.default.setAttributes(
      [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
      ofItemAtPath: audioURL.path
    )
  }

  func remove() {
    try? FileManager.default.removeItem(at: audioURL)
    try? FileManager.default.removeItem(at: metadataURL)
  }
}

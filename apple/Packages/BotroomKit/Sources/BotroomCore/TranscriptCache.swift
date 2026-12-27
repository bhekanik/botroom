import CryptoKit
import Foundation

public struct TranscriptCache: Sendable {
  static let maximumEntries = 150
  static let maximumConversations = 24
  private let directory: URL

  public init(directory: URL) { self.directory = directory }

  private struct Stored: Codable {
    var v = 2
    var view: TranscriptView? = nil
    let chatId: String
    let pages: [TranscriptPage]
  }

  func load(chatId: String, view: TranscriptView = .standard) -> (pages: [TranscriptPage], window: TranscriptWindow)? {
    guard let saved = stored(chatId: chatId, view: view) else { return nil }
    touch(chatId: chatId)
    return saved
  }

  struct Saved {
    let pages: [TranscriptPage]
    let window: TranscriptWindow
    let view: TranscriptView
  }

  func saved(chatId: String) -> Saved? {
    for view in [TranscriptView.standard, .nerd] {
      if let found = stored(chatId: chatId, view: view) { return Saved(pages: found.pages, window: found.window, view: view) }
    }
    return nil
  }

  var hasRoom: Bool { ((try? files().count) ?? 0) < Self.maximumConversations }

  private func stored(chatId: String, view: TranscriptView) -> (pages: [TranscriptPage], window: TranscriptWindow)? {
    guard let data = try? Data(contentsOf: file(chatId)),
          let stored = try? JSONDecoder().decode(Stored.self, from: data), [1, 2].contains(stored.v), stored.chatId == chatId, (stored.view ?? .standard) == view,
          !stored.pages.isEmpty, Self.bounded(stored.pages) == stored.pages,
          stored.pages.allSatisfy({ $0.liveText == nil }), let first = stored.pages.first else { return nil }
    var window = TranscriptWindow(page: first)
    for page in stored.pages.dropFirst() {
      guard case .merged(let next) = window.merge(page, cursor: .after(window.lastId ?? "")) else { return nil }
      window = next
    }
    return (stored.pages, window)
  }

  @discardableResult
  func save(_ pages: [TranscriptPage], chatId: String, view: TranscriptView = .standard) -> Bool {
    let pages = Self.bounded(pages)
    guard !pages.isEmpty, pages.allSatisfy({ $0.liveText == nil }) else { return false }
    do {
      let data = try JSONEncoder().encode(Stored(view: view, chatId: chatId, pages: pages))
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      var folder = directory
      try folder.setResourceValues(values)
      let others = try files().filter { $0 != file(chatId) }.sorted { modified($0) > modified($1) }
      for old in others.dropFirst(Self.maximumConversations - 1) { try FileManager.default.removeItem(at: old) }
      try data.write(to: file(chatId), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch { return false }
  }

  func touch(chatId: String) {
    try? FileManager.default.setAttributes([.modificationDate: Date.now], ofItemAtPath: file(chatId).path)
  }

  @discardableResult
  func retain(chatIds: Set<String>) -> Bool {
    let names = Set(chatIds.map { file($0).lastPathComponent })
    do {
      for old in try files() where !names.contains(old.lastPathComponent) { try FileManager.default.removeItem(at: old) }
      return true
    } catch { return false }
  }

  func remove(chatId: String) { try? FileManager.default.removeItem(at: file(chatId)) }

  func wipe() { try? FileManager.default.removeItem(at: directory) }

  static func appending(_ page: TranscriptPage, to pages: [TranscriptPage]) -> [TranscriptPage] {
    var pages = pages
    if pages.last?.entryIds.isEmpty == true, page.entryIds.isEmpty { pages.removeLast() }
    pages.append(page.settled)
    return bounded(pages)
  }

  static func bounded(_ pages: [TranscriptPage]) -> [TranscriptPage] {
    var pages = pages
    var entries = pages.reduce(0) { $0 + $1.entryIds.count }
    while entries > maximumEntries || pages.count > maximumEntries * 2 + 1 {
      entries -= pages.removeFirst().entryIds.count
    }
    while pages.count > 1, pages.first?.window.firstId == nil { pages.removeFirst() }
    return pages
  }

  private func files() throws -> [URL] {
    guard FileManager.default.fileExists(atPath: directory.path) else { return [] }
    return try FileManager.default.contentsOfDirectory(at: directory,
      includingPropertiesForKeys: [.contentModificationDateKey, .isRegularFileKey], options: [.skipsHiddenFiles])
      .filter { $0.pathExtension == "json" && (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
  }

  private func modified(_ file: URL) -> Date {
    (try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
  }

  private func file(_ chatId: String) -> URL {
    directory.appending(path: SHA256.hash(data: Data(chatId.utf8)).map { String(format: "%02x", $0) }.joined() + ".json")
  }
}

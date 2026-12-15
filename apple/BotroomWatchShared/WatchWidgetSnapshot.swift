import Foundation

public nonisolated struct WatchWidgetSnapshot: Codable, Equatable, Sendable {
  public var signedIn: Bool
  public var needsYouCount: Int
  public var selectedBotName: String
  public var topWaitingBotName: String?
  public var topWaitingBody: String?
  public var updatedAt: Date

  public init(
    signedIn: Bool = false,
    needsYouCount: Int = 0,
    selectedBotName: String = "Botroom",
    topWaitingBotName: String? = nil,
    topWaitingBody: String? = nil,
    updatedAt: Date = Date()
  ) {
    self.signedIn = signedIn
    self.needsYouCount = needsYouCount
    self.selectedBotName = selectedBotName
    self.topWaitingBotName = topWaitingBotName
    self.topWaitingBody = topWaitingBody
    self.updatedAt = updatedAt
  }

  private static var fileURL: URL {
    let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.xyz.planetaryescape.Botroom")
      ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("BotroomWatchShared", isDirectory: true)
    return base.appendingPathComponent("watch-widget-snapshot.json")
  }

  public static func load() -> WatchWidgetSnapshot {
    guard let data = try? Data(contentsOf: fileURL),
          let decoded = try? JSONDecoder().decode(WatchWidgetSnapshot.self, from: data) else {
      return WatchWidgetSnapshot()
    }
    return decoded
  }

  public static func save(_ snapshot: WatchWidgetSnapshot) {
    let dir = fileURL.deletingLastPathComponent()
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    guard let data = try? JSONEncoder().encode(snapshot) else { return }
    try? data.write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }
}

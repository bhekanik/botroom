import Foundation

public struct StoredProfiles: Codable, Equatable, Sendable {
  public var v = 1
  public var active: ConnectionProfile?
  public var lastAddress: BotroomAddress?
  private var permittedPartition: String?
  public var allowsServices: Bool {
    guard let active else { return false }
    return permittedPartition == active.partition
  }

  public init(active: ConnectionProfile? = nil, lastAddress: BotroomAddress? = nil, allowServices: Bool = false) {
    permittedPartition = allowServices ? active?.partition : nil
    self.active = active
    self.lastAddress = lastAddress
  }
}

public protocol ProfileStore: Sendable {
  func load() -> StoredProfiles
  func save(_ profiles: StoredProfiles) throws
}

public struct FileProfileStore: ProfileStore {
  private let url: URL

  public init(directory: URL? = nil) {
    let base = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "Botroom", directoryHint: .isDirectory)
    url = base.appending(path: "profiles.json")
  }

  public func load() -> StoredProfiles {
    guard let data = try? Data(contentsOf: url), let profiles = try? JSONDecoder().decode(StoredProfiles.self, from: data) else {
      return StoredProfiles()
    }
    return profiles
  }

  public func save(_ profiles: StoredProfiles) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try JSONEncoder().encode(profiles).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }
}

public final class MemoryProfileStore: ProfileStore, @unchecked Sendable {
  private let lock = NSLock()
  private var profiles = StoredProfiles()
  public init(_ initial: StoredProfiles = StoredProfiles()) { profiles = initial }
  public func load() -> StoredProfiles { lock.withLock { profiles } }
  public func save(_ next: StoredProfiles) throws { lock.withLock { profiles = next } }
}

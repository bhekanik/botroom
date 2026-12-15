import BotroomContract
import Foundation

public struct DeviceRecord: Codable, Equatable, Sendable {
  public let id: String
  public let token: String
  public let voipToken: String?

  public init(id: String, token: String, voipToken: String? = nil) {
    self.id = id
    self.token = token
    self.voipToken = voipToken
  }
}

public struct DeviceRecordStore: Sendable {
  private let base: URL

  public init(base: URL? = nil) {
    self.base = base ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "Botroom/accounts", directoryHint: .isDirectory)
  }

  public func load(partition: String) -> DeviceRecord? {
    guard let data = try? Data(contentsOf: file(partition)) else { return nil }
    return try? JSONDecoder().decode(DeviceRecord.self, from: data)
  }

  public func save(_ record: DeviceRecord, partition: String) {
    try? FileManager.default.createDirectory(at: file(partition).deletingLastPathComponent(), withIntermediateDirectories: true)
    try? JSONEncoder().encode(record).write(to: file(partition), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  public func delete(partition: String) {
    try? FileManager.default.removeItem(at: file(partition))
  }

  private func file(_ partition: String) -> URL { base.appending(path: "\(partition)/device.json") }
}

public struct PushTarget: Sendable, Equatable {
  public let platform: String
  public let environment: String
  public let bundleId: String
  public let appBuild: String

  public init(platform: String, environment: String, bundleId: String, appBuild: String) {
    self.platform = platform
    self.environment = environment
    self.bundleId = bundleId
    self.appBuild = appBuild
  }
}

public struct PushRegistrar: Sendable {
  let client: NotificationsClient
  let records: DeviceRecordStore
  let target: PushTarget

  public init(client: NotificationsClient = NotificationsClient(), records: DeviceRecordStore = DeviceRecordStore(), target: PushTarget) {
    self.client = client
    self.records = records
    self.target = target
  }

  public func register(token: Data, voipToken: String? = nil, profile: ConnectionProfile, cookie: String) async -> Result<DeviceRecord, NotificationsFailure> {
    let hex = Self.hex(token)
    let previous = records.load(partition: profile.partition)
    let resolvedVoip = target.platform == "ios" ? (voipToken ?? previous?.voipToken) : nil
    let body = Components.Schemas.DeviceRegister(appBuild: target.appBuild, bundleId: target.bundleId, environment: target.environment,
                                                 platform: target.platform, token: hex, voipToken: resolvedVoip)
    switch await client.register(body, at: profile.address, cookie: cookie) {
    case .success(let id):
      let record = DeviceRecord(id: id, token: hex, voipToken: resolvedVoip)
      records.save(record, partition: profile.partition)
      if let previous, previous.id != id {
        _ = await client.remove(deviceId: previous.id, at: profile.address, cookie: cookie)
      }
      return .success(record)
    case .failure(let failure):
      return .failure(failure)
    }
  }

  public func unregister(profile: ConnectionProfile, cookie: String) async {
    guard let record = records.load(partition: profile.partition) else { return }
    _ = await client.remove(deviceId: record.id, at: profile.address, cookie: cookie)
    records.delete(partition: profile.partition)
  }

  public func record(for profile: ConnectionProfile) -> DeviceRecord? { records.load(partition: profile.partition) }

  public func remove(_ record: DeviceRecord, profile: ConnectionProfile, cookie: String) async {
    _ = await client.remove(deviceId: record.id, at: profile.address, cookie: cookie)
  }

  public static func hex(_ token: Data) -> String { token.map { String(format: "%02x", $0) }.joined() }
}

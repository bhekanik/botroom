import Foundation
import Observation

public struct AppleHealthSettings: Equatable, Sendable, Decodable {
  public struct SourcePriority: Equatable, Sendable, Decodable {
    public let sleep: [String]
    public let vitals: [String]
    public let steps: [String]
    public let workouts: [String]
  }

  public struct Webhook: Equatable, Sendable, Decodable {
    public let configured: Bool
    public let last4: String?
    public let endpointTemplate: String
  }

  public struct SyncState: Equatable, Sendable, Decodable {
    public let lastSyncAt: String?
    public let lastSyncSource: String?
    public let totalSamples: Int
    public let latestSleepAt: String?
    public let latestHrvAt: String?
    public let latestWorkoutAt: String?
    public let detectedSources: [String]
  }

  public let connected: Bool
  public let enabled: Bool
  public let fitnessFocus: String
  public let birthYear: Int?
  public let sex: String?
  public let sourcePriorityByMetric: SourcePriority
  public let webhook: Webhook
  public let sync: SyncState

  public var tone: ServiceTone { enabled ? .online : .off }
  public var hasSavedDataOnly: Bool { !enabled && !webhook.configured && sync.totalSamples > 0 }

  public var status: String {
    if !connected {
      return "Not set up. Enable Apple Health on iPhone or configure a push webhook."
    }
    if sync.totalSamples > 0 {
      let samples = sync.totalSamples == 1 ? "1 sample" : "\(sync.totalSamples.formatted()) samples"
      return enabled ? "\(samples) on your server." : "Sync is off. Your server has \(samples)."
    }
    if !enabled { return "Sync is off." }
    return "Connected and waiting for your first health sync."
  }

  public var tool: ToolStatus {
    if !connected {
      return ToolStatus(
        value: "Not set up",
        help: "Sleep, HRV, readiness, and exercise recommendations from Apple Watch or Fitbit Air."
      )
    }
    if !enabled { return ToolStatus(value: "Sync off", help: status) }
    if sync.totalSamples > 0 {
      return ToolStatus(value: "Synced", help: status)
    }
    return ToolStatus(value: "Ready", help: status)
  }
}

public struct AppleHealthSampleUpload: Encodable, Sendable {
  public struct Workout: Encodable, Sendable {
    public let activityType: Int
    public let activityName: String?
    public let durationSec: Double
    public let totalDistanceMeters: Double?
    public let totalEnergyKcal: Double?

    public init(
      activityType: Int,
      activityName: String? = nil,
      durationSec: Double,
      totalDistanceMeters: Double? = nil,
      totalEnergyKcal: Double? = nil
    ) {
      self.activityType = activityType
      self.activityName = activityName
      self.durationSec = durationSec
      self.totalDistanceMeters = totalDistanceMeters
      self.totalEnergyKcal = totalEnergyKcal
    }
  }

  public let sampleUuid: String
  public let type: String
  public let sampleClass: String
  public let startAt: Int64
  public let endAt: Int64
  public let value: Double
  public let unit: String
  public let categoryValue: Int?
  public let workout: Workout?
  public let sourceBundleId: String?
  public let sourceName: String?
  public let deviceName: String?
  public let tzOffsetMinutes: Int?

  public init(
    sampleUuid: String,
    type: String,
    sampleClass: String,
    startAt: Int64,
    endAt: Int64,
    value: Double,
    unit: String,
    categoryValue: Int? = nil,
    workout: Workout? = nil,
    sourceBundleId: String? = nil,
    sourceName: String? = nil,
    deviceName: String? = nil,
    tzOffsetMinutes: Int? = nil
  ) {
    self.sampleUuid = sampleUuid
    self.type = type
    self.sampleClass = sampleClass
    self.startAt = startAt
    self.endAt = endAt
    self.value = value
    self.unit = unit
    self.categoryValue = categoryValue
    self.workout = workout
    self.sourceBundleId = sourceBundleId
    self.sourceName = sourceName
    self.deviceName = deviceName
    self.tzOffsetMinutes = tzOffsetMinutes
  }
}

public struct AppleHealthChangePageUpload: Encodable, Sendable {
  public let deviceId: String
  public let sampleType: String
  public let operationId: String
  public let expectedAnchor: String?
  public let newAnchor: String?
  public let samples: [AppleHealthSampleUpload]
  public let deletedUuids: [String]

  public init(
    deviceId: String,
    sampleType: String,
    operationId: String,
    expectedAnchor: String?,
    newAnchor: String?,
    samples: [AppleHealthSampleUpload],
    deletedUuids: [String]
  ) {
    self.deviceId = deviceId
    self.sampleType = sampleType
    self.operationId = operationId
    self.expectedAnchor = expectedAnchor
    self.newAnchor = newAnchor
    self.samples = samples
    self.deletedUuids = deletedUuids
  }
}

private struct AppleHealthSyncPagesBody: Encodable, Sendable {
  let pages: [AppleHealthChangePageUpload]
}

private struct AppleHealthConfigBody: Encodable, Sendable {
  let enabled: Bool?
  let fitnessFocus: String?
}

private struct AppleHealthDisconnectBody: Encodable, Sendable {
  let deleteData: Bool
}

public struct AppleHealthSyncPagesResult: Decodable, Sendable {
  public let recomputedDates: Int
  public let lastSyncAt: String
}

@MainActor @Observable
public final class AppleHealthStore {
  public enum Key {
    public static let config = "config"
    public static let disconnect = "disconnect"
    public static let sync = "sync"
  }

  public let page: ServicePage<AppleHealthSettings>
  public var value: AppleHealthSettings? { page.value }
  public private(set) var syncing = false
  public private(set) var syncError: String?
  public private(set) var lastLocalSyncSummary: String?
  private let account: ServiceAccount
  private let healthSync: any AppleHealthSyncSource
  private var syncSession: UUID?

  init(_ account: ServiceAccount, healthSync: any AppleHealthSyncSource = AppleHealthKitSyncCoordinator()) {
    self.account = account
    self.healthSync = healthSync
    page = ServicePage(
      account: account,
      path: "/api/v1/apple-health",
      unreadable: "Couldn’t load your Apple Health settings",
      decode: ServiceEnvelope<AppleHealthSettings>.decode
    )
  }

  public var supportsDeviceHealthKit: Bool { healthSync.isAvailable }

  @discardableResult
  public func updateFocus(_ focus: String) async -> Bool {
    await page.change(
      Key.config,
      .service("/api/v1/apple-health/config", AppleHealthConfigBody(enabled: nil, fitnessFocus: focus))
    ) { _, now in now.fitnessFocus == focus }
  }

  @discardableResult
  public func disconnect(deleteData: Bool) async -> Bool {
    stopSync()
    return await page.change(
      Key.disconnect,
      .service("/api/v1/apple-health/disconnect", AppleHealthDisconnectBody(deleteData: deleteData))
    ) { _, now in !now.enabled && !now.webhook.configured && (!deleteData || now.sync.totalSamples == 0) }
  }

  func stopSync() {
    syncSession = nil
    healthSync.stopObserving()
    lastLocalSyncSummary = nil
    syncError = nil
  }

  @discardableResult
  public func authorizeAndSync(days: Int = 14, fitnessFocus: String? = nil) async -> Bool {
    guard !syncing, account.isCurrent() else { return false }
    guard healthSync.isAvailable else {
      syncError = "Apple Health sync is only available on iPhone."
      return false
    }
    stopSync()
    let session = UUID()
    syncSession = session
    syncing = true
    defer { syncing = false }
    do {
      try await healthSync.requestAuthorization()
      guard session == syncSession, account.isCurrent() else { return false }
      let pages = try await healthSync.collectRecentPages(days: days)
      guard session == syncSession, account.isCurrent() else { return false }
      guard !pages.isEmpty else {
        syncError = "No recent samples to sync. Check the categories you shared in Apple Health."
        return false
      }
      await page.refresh()
      guard session == syncSession, account.isCurrent() else { return false }
      guard page.fresh, let settings = value else {
        syncError = "Couldn’t check your Apple Health settings. Try again."
        return false
      }
      if !settings.enabled || (fitnessFocus != nil && fitnessFocus != settings.fitnessFocus) {
        let enabled = await page.change(
          Key.config,
          .service("/api/v1/apple-health/config", AppleHealthConfigBody(enabled: true, fitnessFocus: fitnessFocus))
        ) { _, now in now.enabled && (fitnessFocus == nil || now.fitnessFocus == fitnessFocus) }
        guard session == syncSession, account.isCurrent() else { return false }
        guard enabled, value?.enabled == true else {
          syncError = "Couldn’t turn on Apple Health sync. Check your server and try again."
          return false
        }
      }
      try await uploadPages(pages, session: session)
      guard session == syncSession, account.isCurrent() else { return false }
      healthSync.installBackgroundObservers { [weak self] pages in
        guard let self, session == self.syncSession, self.account.isCurrent() else { return }
        let settings = await self.account.reply(
          "/api/v1/apple-health",
          unreadable: "Couldn’t check your Apple Health settings.",
          decode: ServiceEnvelope<AppleHealthSettings>.decode
        )
        guard session == self.syncSession, self.account.isCurrent() else { return }
        switch settings {
        case .value(let current):
          guard current.enabled else {
            self.stopSync()
            await self.page.refresh()
            return
          }
        case .signedOut:
          self.stopSync()
          self.account.onSignedOut()
          return
        case .failed(let message):
          self.syncError = message
          return
        }
        do {
          try await self.uploadPages(pages, session: session)
        } catch {
          guard session == self.syncSession else { return }
          self.syncError = error.localizedDescription
          await self.page.refresh()
          if self.value?.enabled == false { self.stopSync() }
        }
      }
      lastLocalSyncSummary = "Synced \(pages.reduce(0) { $0 + $1.samples.count }) samples."
      await page.refresh()
      guard session == syncSession, account.isCurrent() else { return false }
      if page.fresh, value?.enabled == false {
        stopSync()
        return false
      }
      return true
    } catch {
      guard session == syncSession else { return false }
      syncError = error.localizedDescription
      return false
    }
  }

  private func uploadPages(_ pages: [AppleHealthChangePageUpload], session: UUID) async throws {
    let chunkSize = 8
    var index = 0
    while index < pages.count {
      guard syncSession == session, account.isCurrent() else { throw CancellationError() }
      let end = min(index + chunkSize, pages.count)
      let slice = Array(pages[index..<end])
      guard let request = PreferenceRequest.service(
        "/api/v1/apple-health/sync-pages",
        AppleHealthSyncPagesBody(pages: slice),
        timeout: 90
      ) else {
        throw NSError(domain: "AppleHealthStore", code: 1, userInfo: [NSLocalizedDescriptionKey: "Could not encode Apple Health sync payload."])
      }
      let reply = await request.reply(
        account.http,
        address: account.address,
        cookie: account.cookie,
        unreadable: "Could not read Apple Health sync response.",
        decode: ServiceEnvelope<AppleHealthSyncPagesResult>.decode
      )
      switch reply {
      case .value:
        index = end
      case .failed(let message):
        throw NSError(domain: "AppleHealthStore", code: 2, userInfo: [NSLocalizedDescriptionKey: message])
      case .signedOut:
        account.onSignedOut()
        throw NSError(domain: "AppleHealthStore", code: 3, userInfo: [NSLocalizedDescriptionKey: "Signed out."])
      }
    }
  }
}

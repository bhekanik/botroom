import Foundation

@MainActor
protocol AppleHealthSyncSource: AnyObject {
  var isAvailable: Bool { get }
  func requestAuthorization() async throws
  func collectRecentPages(days: Int) async throws -> [AppleHealthChangePageUpload]
  func installBackgroundObservers(onPages: @escaping @MainActor ([AppleHealthChangePageUpload]) async -> Void)
  func stopObserving()
}

#if os(iOS) && canImport(HealthKit)
import HealthKit
import UIKit

private final class AckOnce: @unchecked Sendable {
  private let lock = NSLock()
  private var handler: (() -> Void)?

  init(_ handler: @escaping () -> Void) {
    self.handler = handler
  }

  func call() {
    lock.lock()
    let fn = handler
    handler = nil
    lock.unlock()
    fn?()
  }
}

@MainActor
final class AppleHealthKitSyncCoordinator: AppleHealthSyncSource {
  private let store = HKHealthStore()
  private let deviceId: String
  private var observers: [HKObserverQuery] = []
  private var pendingSyncOnUnlock = false
  private var unlockObserver: NSObjectProtocol?
  private var onBackgroundPages: (@MainActor ([AppleHealthChangePageUpload]) async -> Void)?

  private static let immediateTypes: Set<String> = [
    HKCategoryTypeIdentifier.sleepAnalysis.rawValue,
    HKObjectType.workoutType().identifier,
    HKQuantityTypeIdentifier.heartRateVariabilitySDNN.rawValue,
    HKQuantityTypeIdentifier.restingHeartRate.rawValue,
    HKQuantityTypeIdentifier.respiratoryRate.rawValue,
    HKQuantityTypeIdentifier.appleSleepingWristTemperature.rawValue,
    HKQuantityTypeIdentifier.oxygenSaturation.rawValue,
    HKQuantityTypeIdentifier.vo2Max.rawValue,
    HKQuantityTypeIdentifier.bodyMass.rawValue,
  ]

  init() {
    let key = "botroom.appleHealth.deviceId"
    if let saved = UserDefaults.standard.string(forKey: key), !saved.isEmpty {
      deviceId = saved
    } else {
      let created = UUID().uuidString
      UserDefaults.standard.set(created, forKey: key)
      deviceId = created
    }
  }

  var isAvailable: Bool { HKHealthStore.isHealthDataAvailable() }

  private func coreReadTypes() -> [HKSampleType] {
    var types: [HKSampleType] = []
    let quantityIds: [HKQuantityTypeIdentifier] = [
      .heartRateVariabilitySDNN,
      .restingHeartRate,
      .heartRate,
      .respiratoryRate,
      .oxygenSaturation,
      .appleSleepingWristTemperature,
      .stepCount,
      .activeEnergyBurned,
      .basalEnergyBurned,
      .distanceWalkingRunning,
      .distanceCycling,
      .distanceSwimming,
      .appleExerciseTime,
      .vo2Max,
      .bodyMass,
    ]
    for id in quantityIds {
      if let t = HKQuantityType.quantityType(forIdentifier: id) { types.append(t) }
    }
    if let sleep = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) {
      types.append(sleep)
    }
    types.append(HKObjectType.workoutType())
    return types
  }

  func requestAuthorization() async throws {
    guard isAvailable else { return }
    let readSet = Set<HKObjectType>(coreReadTypes())
    try await store.requestAuthorization(toShare: [], read: readSet)
  }

  func collectRecentPages(days: Int) async throws -> [AppleHealthChangePageUpload] {
    guard isAvailable else { return [] }
    let start = Calendar.current.date(byAdding: .day, value: -max(1, days), to: Date()) ?? Date()
    let predicate = HKQuery.predicateForSamples(withStart: start, end: Date(), options: [])
    var pages: [AppleHealthChangePageUpload] = []
    for sampleType in coreReadTypes() {
      let samples = try await fetchSamples(for: sampleType, predicate: predicate)
      if samples.isEmpty { continue }
      let chunks = stride(from: 0, to: samples.count, by: 400).map {
        Array(samples[$0..<min($0 + 400, samples.count)])
      }
      for chunk in chunks {
        pages.append(
          AppleHealthChangePageUpload(
            deviceId: deviceId,
            sampleType: sampleType.identifier,
            operationId: "recent-\(sampleType.identifier)-\(UUID().uuidString)",
            expectedAnchor: nil,
            newAnchor: nil,
            samples: chunk,
            deletedUuids: []
          )
        )
      }
    }
    return pages
  }

  func installBackgroundObservers(onPages: @escaping @MainActor ([AppleHealthChangePageUpload]) async -> Void) {
    self.onBackgroundPages = onPages
    guard isAvailable, observers.isEmpty else { return }

    if unlockObserver == nil {
      unlockObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.protectedDataDidBecomeAvailableNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor in
          guard let self, self.pendingSyncOnUnlock else { return }
          self.pendingSyncOnUnlock = false
          if let pages = try? await self.collectRecentPages(days: 2), !pages.isEmpty {
            await self.onBackgroundPages?(pages)
          }
        }
      }
    }

    for sampleType in coreReadTypes() {
      let frequency: HKUpdateFrequency = Self.immediateTypes.contains(sampleType.identifier) ? .immediate : .hourly
      store.enableBackgroundDelivery(for: sampleType, frequency: frequency) { _, _ in }
      let query = HKObserverQuery(sampleType: sampleType, predicate: nil) { [weak self] _, completion, error in
        let ack = AckOnce(completion)
        guard error == nil, let self else {
          ack.call()
          return
        }
        Task { @MainActor in
          defer { ack.call() }
          guard UIApplication.shared.isProtectedDataAvailable else {
            self.pendingSyncOnUnlock = true
            return
          }
          let predicate = HKQuery.predicateForSamples(
            withStart: Date().addingTimeInterval(-48 * 3600),
            end: Date(),
            options: []
          )
          if let samples = try? await self.fetchSamples(for: sampleType, predicate: predicate), !samples.isEmpty {
            let page = AppleHealthChangePageUpload(
              deviceId: self.deviceId,
              sampleType: sampleType.identifier,
              operationId: "bg-\(sampleType.identifier)-\(UUID().uuidString)",
              expectedAnchor: nil,
              newAnchor: nil,
              samples: Array(samples.prefix(400)),
              deletedUuids: []
            )
            await self.onBackgroundPages?([page])
          }
        }
      }
      observers.append(query)
      store.execute(query)
    }
  }

  func stopObserving() {
    onBackgroundPages = nil
    pendingSyncOnUnlock = false
    if let unlockObserver {
      NotificationCenter.default.removeObserver(unlockObserver)
      self.unlockObserver = nil
    }
    for query in observers { store.stop(query) }
    observers.removeAll()
  }

  private func fetchSamples(for sampleType: HKSampleType, predicate: NSPredicate) async throws -> [AppleHealthSampleUpload] {
    try await withCheckedThrowingContinuation { continuation in
      let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)
      let query = HKSampleQuery(sampleType: sampleType, predicate: predicate, limit: 1000, sortDescriptors: [sort]) { _, results, error in
        if let error {
          continuation.resume(throwing: error)
          return
        }
        let tzOffset = TimeZone.current.secondsFromGMT() / 60
        let mapped = (results ?? []).compactMap { Self.mapSample($0, tzOffsetMinutes: tzOffset) }
        continuation.resume(returning: mapped)
      }
      store.execute(query)
    }
  }

  private nonisolated static func unitFor(_ id: HKQuantityTypeIdentifier) -> (HKUnit, String) {
    switch id {
    case .heartRateVariabilitySDNN:
      return (.secondUnit(with: .milli), "ms")
    case .restingHeartRate, .heartRate:
      return (HKUnit.count().unitDivided(by: .minute()), "bpm")
    case .respiratoryRate:
      return (HKUnit.count().unitDivided(by: .minute()), "count/min")
    case .oxygenSaturation:
      return (.percent(), "%")
    case .appleSleepingWristTemperature:
      return (.degreeCelsius(), "degC")
    case .stepCount:
      return (.count(), "count")
    case .activeEnergyBurned, .basalEnergyBurned:
      return (.kilocalorie(), "kcal")
    case .distanceWalkingRunning, .distanceCycling, .distanceSwimming:
      return (.meter(), "m")
    case .appleExerciseTime:
      return (.minute(), "min")
    case .vo2Max:
      return (HKUnit.literUnit(with: .milli).unitDivided(by: .gramUnit(with: .kilo).unitMultiplied(by: .minute())), "mL/kg/min")
    case .bodyMass:
      return (.gramUnit(with: .kilo), "kg")
    default:
      return (.count(), "count")
    }
  }

  private nonisolated static func mapSample(_ sample: HKSample, tzOffsetMinutes: Int) -> AppleHealthSampleUpload? {
    let startAt = Int64(sample.startDate.timeIntervalSince1970 * 1000)
    let endAt = Int64(sample.endDate.timeIntervalSince1970 * 1000)
    let bundleId = sample.sourceRevision.source.bundleIdentifier
    let sourceName = sample.sourceRevision.source.name
    let deviceName = sample.device?.name

    if let q = sample as? HKQuantitySample {
      let id = HKQuantityTypeIdentifier(rawValue: q.quantityType.identifier)
      let (unit, label) = unitFor(id)
      guard q.quantity.is(compatibleWith: unit) else { return nil }
      return AppleHealthSampleUpload(
        sampleUuid: q.uuid.uuidString,
        type: q.quantityType.identifier,
        sampleClass: "quantity",
        startAt: startAt,
        endAt: endAt,
        value: q.quantity.doubleValue(for: unit),
        unit: label,
        sourceBundleId: bundleId,
        sourceName: sourceName,
        deviceName: deviceName,
        tzOffsetMinutes: tzOffsetMinutes
      )
    }

    if let c = sample as? HKCategorySample {
      return AppleHealthSampleUpload(
        sampleUuid: c.uuid.uuidString,
        type: c.categoryType.identifier,
        sampleClass: "category",
        startAt: startAt,
        endAt: endAt,
        value: Double(endAt - startAt) / 60_000.0,
        unit: "min",
        categoryValue: c.value,
        sourceBundleId: bundleId,
        sourceName: sourceName,
        deviceName: deviceName,
        tzOffsetMinutes: tzOffsetMinutes
      )
    }

    if let w = sample as? HKWorkout {
      let activityType = Int(w.workoutActivityType.rawValue)
      let dist = w.totalDistance?.doubleValue(for: .meter())
      let energy = w.statistics(for: HKQuantityType(.activeEnergyBurned))?.sumQuantity()?.doubleValue(for: .kilocalorie())
      return AppleHealthSampleUpload(
        sampleUuid: w.uuid.uuidString,
        type: "workout_\(activityType)",
        sampleClass: "workout",
        startAt: startAt,
        endAt: endAt,
        value: w.duration / 60.0,
        unit: "min",
        workout: .init(
          activityType: activityType,
          durationSec: w.duration,
          totalDistanceMeters: dist,
          totalEnergyKcal: energy
        ),
        sourceBundleId: bundleId,
        sourceName: sourceName,
        deviceName: deviceName,
        tzOffsetMinutes: tzOffsetMinutes
      )
    }
    return nil
  }
}
#else
@MainActor
final class AppleHealthKitSyncCoordinator: AppleHealthSyncSource {
  var isAvailable: Bool { false }
  func stopObserving() {}
  func requestAuthorization() async throws {}
  func collectRecentPages(days: Int) async throws -> [AppleHealthChangePageUpload] { [] }
  func installBackgroundObservers(onPages: @escaping @MainActor ([AppleHealthChangePageUpload]) async -> Void) {}
}
#endif

import Foundation
import Testing
@testable import BotroomCore

@MainActor
private final class HealthSource: AppleHealthSyncSource {
  var isAvailable = true
  var hasSamples = true
  var callback: (@MainActor ([AppleHealthChangePageUpload]) async -> Void)?
  var duringRead: (() -> Void)?
  var pages: [AppleHealthChangePageUpload] {
    guard hasSamples else { return [] }
    let sample = AppleHealthSampleUpload(sampleUuid: "s", type: "steps", sampleClass: "quantity", startAt: 500, endAt: 800, value: 3, unit: "count")
    return [AppleHealthChangePageUpload(deviceId: "phone", sampleType: "steps", operationId: "one", expectedAnchor: nil, newAnchor: nil, samples: [sample], deletedUuids: [])]
  }

  func requestAuthorization() async throws {}
  func collectRecentPages(days: Int) async throws -> [AppleHealthChangePageUpload] {
    duringRead?()
    return pages
  }
  func installBackgroundObservers(onPages: @escaping @MainActor ([AppleHealthChangePageUpload]) async -> Void) {
    callback = onPages
  }
  func stopObserving() { callback = nil }
}

private actor HealthServer: HTTPClient {
  var enabled = false
  var fitnessFocus = "general"
  var requests: [String] = []
  var retainedSamples = 0

  func simulateFailedDeletion() { retainedSamples = 1 }

  func disconnect() { enabled = false }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let path = request.url?.lastPathComponent ?? ""
    requests.append(path)
    switch path {
    case "config":
      let body = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      if let state = body?["enabled"] as? Bool { enabled = state }
      if let focus = body?["fitnessFocus"] as? String { fitnessFocus = focus }
    case "disconnect":
      guard retainedSamples == 0 else { throw .unreachable }
      enabled = false
    case "sync-pages":
      return response(#"{"recomputedDates":1,"lastSyncAt":"2026-12-20T00:00:00Z"}"#)
    default: break
    }
    return response("""
      {"connected":\(enabled || retainedSamples > 0),"enabled":\(enabled),"fitnessFocus":"\(fitnessFocus)",
       "sourcePriorityByMetric":{"sleep":[],"steps":[],"workouts":[],"vitals":[]},
       "webhook":{"configured":false,"endpointTemplate":""},
       "sync":{"totalSamples":\(retainedSamples),"detectedSources":[]}}
      """)
  }

  private func response(_ data: String) -> HTTPResult {
    let body = #"{"data":\#(data),"meta":{"requestId":"test","contractVersion":"1"}}"#
    return HTTPResult(status: 200, headers: [:], body: Data(body.utf8))
  }
}

@MainActor
@Suite struct AppleHealthStoreTests {
  private let source = HealthSource()
  private let server = HealthServer()

  private func store() throws -> AppleHealthStore {
    let account = ServiceAccount(address: try BotroomAddress.parse("botroom.example.com"), cookie: "test",
                                 http: server, isCurrent: { true }, onSignedOut: { Issue.record("Unexpected sign-out") })
    return AppleHealthStore(account, healthSync: source)
  }

  @Test func noSamplesOrEndingTheSessionWhileReadingDoesNotEnableSync() async throws {
    let store = try store()
    source.hasSamples = false
    #expect(await store.authorizeAndSync(fitnessFocus: "strength") == false)
    #expect(store.syncError != nil)
    source.hasSamples = true
    source.duringRead = { [weak store] in store?.stopSync() }
    #expect(await store.authorizeAndSync() == false)
    let requests = await server.requests
    #expect(requests.isEmpty)
    #expect(source.callback == nil)
  }

  @Test func aRemoteDisconnectStopsBackgroundUploadsBeforeSendingAnotherSample() async throws {
    let store = try store()
    #expect(await store.authorizeAndSync(fitnessFocus: "strength"))
    #expect(await server.fitnessFocus == "strength")
    #expect(await server.requests == ["apple-health", "config", "sync-pages", "apple-health"])
    let onPages = try #require(source.callback)
    await server.disconnect()
    await onPages(source.pages)
    #expect(source.callback == nil)
    #expect(store.value?.enabled == false)
    let requests = await server.requests
    #expect(requests.filter { $0 == "sync-pages" }.count == 1)
  }

  @Test func aLostDeletionRequestCannotCountAsSuccessJustBecauseSyncIsOff() async throws {
    let store = try store()
    await server.simulateFailedDeletion()
    await store.page.refresh()
    #expect(store.value?.enabled == false)
    #expect(store.value?.tool.value == "Sync off")
    #expect(store.value?.hasSavedDataOnly == true)
    #expect(store.value?.status == "Sync is off. Your server has 1 sample.")
    #expect(await store.disconnect(deleteData: true) == false)
    #expect(await server.requests == ["apple-health", "disconnect", "apple-health"])
    #expect(store.value?.sync.totalSamples == 1)
  }

  @Test func aLateObserverCannotRestartSyncAfterDisconnect() async throws {
    let store = try store()
    #expect(await store.authorizeAndSync())
    let onPages = try #require(source.callback)
    #expect(await store.disconnect(deleteData: true))
    let initial = await server.requests
    await onPages(source.pages)
    #expect(await server.requests == initial)
    #expect(source.callback == nil)
    #expect(await store.updateFocus("endurance"))
    #expect(await server.enabled == false)
  }
}

import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct SignedInDevicesTests {
  private static let here = String(repeating: "a", count: 64)
  private static let phone = String(repeating: "b", count: 64)
  private static func row(_ id: String, current: Bool, label: String, active: Double, push: Bool = false) -> String {
    #"{"id":"\#(id)","current":\#(current),"label":"\#(label)","createdAt":1,"lastActiveAt":\#(active),"push":\#(push)}"#
  }

  @Test func theListPutsThisDeviceFirstAndSaysWhenEachWasActive() async throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "Europe/London")!
    let now = try #require(calendar.date(from: DateComponents(year: 2026, month: 12, day: 2, hour: 15)))
    let yesterday = now.addingTimeInterval(-86_400).timeIntervalSince1970 * 1000
    let server = DevicesServer(lists: [[Self.row(Self.phone, current: false, label: "iPhone · Botroom app", active: yesterday, push: true),
                                        Self.row(Self.here, current: true, label: "Mac · Safari", active: 1)]])
    let store = SignedInDevicesStore(ServiceFixtures.account(server))
    await store.page.refresh()
    let devices = try #require(store.devices)
    #expect(devices.map(\.label) == ["Mac · Safari", "iPhone · Botroom app"])
    #expect(devices[0].help(now: now, calendar: calendar) == "This device")
    #expect(devices[1].help(now: now, calendar: calendar) == "Active yesterday · Gets notifications")
    #expect(SignedInDevice.activeWords(now.timeIntervalSince1970 * 1000, now: now, calendar: calendar) == "Active today")
    #expect(SignedInDevice.activeWords(now.addingTimeInterval(-3 * 86_400).timeIntervalSince1970 * 1000, now: now, calendar: calendar) == "Active 3 days ago")
  }

  @Test func signingOutWaitsForTheServerAndNeverSendsThisDevice() async throws {
    let server = DevicesServer(lists: [[Self.row(Self.here, current: true, label: "Mac · Safari", active: 1), Self.row(Self.phone, current: false, label: "iPhone · Botroom app", active: 1)],
                                       [Self.row(Self.here, current: true, label: "Mac · Safari", active: 1)]])
    let store = SignedInDevicesStore(ServiceFixtures.account(server))
    await store.page.refresh()
    let devices = try #require(store.devices)
    #expect(await store.signOut(devices[0]) == false)
    #expect(await store.signOut(devices[1]))
    #expect(await server.revoked == [Self.phone])
    #expect(store.devices?.map(\.id) == [Self.here] && store.notice == nil)
  }

  @Test func aDeviceAlreadyGoneSaysSo() async throws {
    let server = DevicesServer(lists: [[Self.row(Self.phone, current: false, label: "iPhone · Botroom app", active: 1)], []], revoked: false)
    let store = SignedInDevicesStore(ServiceFixtures.account(server))
    await store.page.refresh()
    #expect(await store.signOut(try #require(store.devices?.first)))
    #expect(store.notice == SignedInDevicesStore.alreadySignedOut)
  }
}

actor DevicesServer: HTTPClient {
  private var lists: [[String]]
  private let answer: Bool
  private(set) var revoked: [String] = []

  init(lists: [[String]], revoked: Bool = true) { self.lists = lists; answer = revoked }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let path = request.url?.path ?? ""
    if request.httpMethod == "POST", path.hasPrefix("/api/v1/account/sessions/"), path.hasSuffix("/revoke") {
      revoked.append(path.split(separator: "/").dropLast().last.map(String.init) ?? "")
      return SettingsServer.ok(#"{"revoked":\#(answer)}"#)
    }
    guard path == "/api/v1/account/sessions" else { return ScriptedTranscripts.missing }
    let shown = lists.count > 1 ? lists.removeFirst() : lists.first ?? []
    return SettingsServer.ok(#"{"sessions":[\#(shown.joined(separator: ","))]}"#)
  }
}

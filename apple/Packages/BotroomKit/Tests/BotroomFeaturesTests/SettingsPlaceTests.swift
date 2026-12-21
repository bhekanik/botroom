#if os(macOS)
import AppKit
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct SettingsPlaceTests {
  private let address = try! BotroomAddress.parse("room.example.com")

  @Test func onlyTheSettingsTheAppHasOpenInTheApp() throws {
    #expect(SettingsPlace(address.url("/?settings=voice"), at: address) == .voice)
    #expect(SettingsPlace(address.url("/?settings=job-search"), at: address) == .jobSearch)
    #expect(SettingsPlace(address.url("/?settings=about"), at: address) == .about)
    for (section, place) in [("app-connections", SettingsPlace.appConnections), ("people", .people), ("phone", .phone), ("apple-health", .appleHealth), ("whatsapp", .whatsapp), ("skills", .skills), ("computers", .computers), ("services", .services), ("advanced", .advanced)] {
      #expect(SettingsPlace(address.url("/?settings=\(section)"), at: address) == place)
    }
    #expect(SettingsPlace(address.url("/doctor"), at: address) == .doctor && SettingsPlace(address.url("/?settings=doctor"), at: address) == nil)
    #expect(SettingsPlace(address.url("/?settings=computers&from=app"), at: address) == nil)
    for place in [SettingsPlace.safety, .secrets] { #expect(SettingsPlace(place.url(address), at: address) == place) }
    #expect(SettingsPlace(address.url("/?settings=account"), at: address) == nil)
    #expect(SettingsPlace(address.url("/?settings=voice&x=1"), at: address) == nil)
    #expect(SettingsPlace(try #require(URL(string: "https://elsewhere.example.com/?settings=voice")), at: address) == nil)
  }

  @Test func aTypedKeyIsClearedWhenItsSettingsScreenGoesAway() async throws {
    let entry = SecretEntry()
    let preferences = TestPreferences()
    defer { preferences.remove() }
    let form = Form { ServiceKeyForm(label: "API key", entry: entry, saving: false, canSave: true) { _ in } }
      .modifier(SecretVisit(entry: entry)).defaultAppStorage(preferences.store)
    let host = NSHostingView(rootView: AnyView(form))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 420, height: 400), styleMask: [.titled], backing: .buffered, defer: false)
    window.contentView = host
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    entry["key"] = "early"
    for _ in 0..<200 where !entry.isEmpty { try await Task.sleep(for: .milliseconds(25)) }
    #expect(entry.isEmpty)
    entry["key"] = "FIXTURE-not-a-real-key"
    host.rootView = AnyView(Text("Sign in"))
    for _ in 0..<200 where !entry.isEmpty { try await Task.sleep(for: .milliseconds(25)) }
    #expect(entry.isEmpty)
  }
}
#endif

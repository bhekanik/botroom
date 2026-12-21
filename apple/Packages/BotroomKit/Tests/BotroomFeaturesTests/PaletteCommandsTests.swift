import Foundation
import Testing
@testable import BotroomCore
@testable import BotroomFeatures

@MainActor @Suite struct PaletteCommandsTests {
  @Test func theSettingsActionsAreTheWebsInTheWebsOrder() throws {
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("palette.example.com"), account: Account(id: "a", name: "A", email: "a@example.com")),
                         cookie: "c", onSignedOut: {})
    defer { room.endSession() }
    var opened: [SettingsPlace] = []
    var root = 0
    let commands = PaletteCommands(room: room, openBot: nil, dark: false, newBot: {}, settings: { root += 1 }, place: { opened.append($0) }, panel: {}, theme: {})
    let settings = commands.actions.filter { $0.label.hasPrefix("Open Settings → ") }
    #expect(settings.map(\.label) == [
      "Open Settings → Account", "Open Settings → General", "Open Settings → General → Services & technology", "Open Settings → General → Advanced",
      "Open Settings → About you", "Open Settings → People", "Open Settings → Models", "Open Settings → Tools", "Open Settings → Tools → App connections", "Open Settings → Tools → Voice", "Open Settings → Tools → Phone",
      "Open Settings → Tools → Web search", "Open Settings → Tools → Home Assistant", "Open Settings → Tools → Apple Health", "Open Settings → Tools → WhatsApp", "Open Settings → Tools → Job search", "Open Settings → Tools → Skills",
      "Open Settings → Computers", "Open Settings → Safety", "Open Settings → Safety → Keys and passwords", "Open Settings → Usage & limits",
    ])
    for (query, expected) in [
      ("sign-in", "account"), ("dark mode", "general"), ("light mode", "general"), ("time zone", "general"),
      ("ring my iPhone", "general"), ("voice calls", "voice"), ("outbound calls", "phone"), ("spending", "usage"),
      ("MacBook", "computers"), ("passkeys", "account"), ("aliases", "people"), ("connect apps", "app-connections"), ("fitbit", "apple-health"), ("whatsapp", "whatsapp"), ("firecrawl", "job-search"), ("ollama", "models"),
    ] {
      #expect(settings.filter { $0.matches(query) }.map(\.id) == ["settings-" + expected])
    }
    #expect(settings.filter { $0.matches("phone calls") }.map(\.id) == ["settings-general", "settings-voice", "settings-phone"])
    room.search.query = "phone"
    #expect(commands.actions.first { $0.matches("phone") && $0.id.hasPrefix("settings-") }?.id == "settings-phone")
    for action in settings { action.run() }
    #expect(root == 2, "Account and General open Settings, because the apps have no page for either.")
    #expect(opened == [.services, .advanced, .about, .people, .models, .tools, .appConnections, .voice, .phone, .webSearch, .homeAssistant, .appleHealth, .whatsapp, .jobSearch, .skills, .computers,
                       .safety, .secrets, .usage])
  }

  #if os(macOS)
  @Test func macSearchOpensTheNamedSettingsTabEvenAfterSafety() throws {
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("palette.example.com"), account: Account(id: "a", name: "A", email: "a@example.com")),
                         cookie: "c", onSignedOut: {})
    defer { room.endSession() }
    let selection = MacSettingsSelection()
    var opened: MacSettingsSelection.Tab?
    var commands = PaletteCommands(room: room, openBot: nil, dark: false, newBot: {}, settings: { opened = selection.tab }, place: { _ in }, panel: {}, theme: {})
    let order = commands.actions.map(\.id)
    commands.macSettings = selection
    commands.canShowNotifications = { true }
    #expect(commands.actions.map(\.id) == order)
    let cases: [(String, String, MacSettingsSelection.Tab, String)] = [
      ("passkeys", "account", .general, "General (Passkeys)"),
      ("account", "account", .general, "General (Account)"),
      ("time zone", "general", .general, "General"),
      ("General", "general", .general, "General"),
      ("accent", "general", .appearance, "Appearance"),
      ("dark mode", "general", .appearance, "Appearance"),
      ("reduce motion", "general", .appearance, "Appearance"),
      ("Nerd view", "general", .appearance, "Appearance"),
      ("conversation text size", "general", .appearance, "Appearance"),
      ("notifications", "general", .notifications, "Notifications"),
      ("alerts", "general", .notifications, "Notifications"),
      ("Phone calls on iPhone", "general", .notifications, "Notifications"),
    ]
    for (query, id, tab, label) in cases {
      selection.tab = .safety
      opened = nil
      room.search.query = query
      let action = try #require(commands.actions.first { $0.id == "settings-" + id && $0.matches(query) })
      #expect(action.label == "Open Settings → " + label)
      room.search.query = ""
      action.run()
      #expect(opened == tab)
    }
    commands.canShowNotifications = { false }
    room.search.query = "notifications"
    let fallback = try #require(commands.actions.first { $0.id == "settings-general" })
    #expect(fallback.label == "Open Settings → General")
    fallback.run()
    #expect(opened == .general)
  }
  #endif

  @Test func safetyAndItsKeysAreFoundByTheWebsWords() throws {
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("palette.example.com"), account: Account(id: "a", name: "A", email: "a@example.com")),
                         cookie: "c", onSignedOut: {})
    defer { room.endSession() }
    let actions = PaletteCommands(room: room, openBot: nil, dark: false, newBot: {}, settings: {}, place: { _ in }, panel: {}, theme: {}).actions
    let safety = try #require(actions.first { $0.id == "settings-safety" })
    let secrets = try #require(actions.first { $0.id == "settings-secrets" })
    for word in ["permissions", "trust", "grants", "revoke", "audit", "auto-review", "file access"] { #expect(safety.matches(word), "\(word)") }
    for word in ["secrets", "password", "api key", "credential", "vault"] { #expect(secrets.matches(word), "\(word)") }
  }
}

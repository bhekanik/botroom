#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct ProvidersRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["PROVIDERS_OUTPUT"] != nil))
  func writesTheMacScreens() async throws {
    let env = ProcessInfo.processInfo.environment
    Typography.registerFonts()
    let output = URL(filePath: try #require(env["PROVIDERS_OUTPUT"]))
    let address = try BotroomAddress.parse(try #require(env["PROVIDERS_ORIGIN"]), allowLoopbackHTTP: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    try await reset(address, #"{"connected":true,"search":true}"#)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture", name: "Alex", email: "alex@example.com")), cookie: "fixture", onSignedOut: {})
    let services = room.services
    await room.models.refresh()
    await services.openRouter.page.refresh()
    await services.customProviders.page.refresh()
    for scheme in [ColorScheme.light, .dark] {
      try await write("models", height: 1900, scheme, output) { ModelsSettingsView(room: room) }
      try await write("openrouter", height: 360, scheme, output) { OpenRouterSettingsView(room: room) }
      try await write("openrouter-picker", height: 620, scheme, output) { OpenRouterPickerView(services: services) }
      try await write("chatgpt-picker", height: 420, scheme, output) { SubscriptionPickerView(models: room.models) }
      try await write("ranking", height: 420, scheme, output) { ModelRankingView(services: services) }
      try await write("custom", height: 420, scheme, output) { CustomProviderView(services: services, id: "custom-home") }
      try await write("add-provider", width: 440, height: 520, scheme, output, stack: false) { AddProviderSheet(store: services.customProviders) }
      try await write("tools", height: 980, scheme, output) { ToolsSettingsView(room: room) }
      try await write("web-search", height: 420, scheme, output) { WebSearchSettingsView(room: room) }
      try await write("home-assistant", height: 320, scheme, output) { HomeAssistantSettingsView(room: room) }
      try await write("job-search", height: 320, scheme, output) { JobSearchSettingsView(room: room) }
      try await write("voice", height: 900, scheme, output) { VoicePreferencesView(room: room) }
      try await write("voice-key", height: 760, scheme, output) { VoiceProviderView(room: room, id: "deepgram") }
      try await write("voice-server", height: 860, scheme, output) { VoiceProviderView(room: room, id: "kokoro") }
      await services.chatGPT.page.refresh()
      _ = await services.chatGPT.start()
      try await write("chatgpt", height: 640, scheme, output) { ChatGPTSettingsView(services: services) }
      if let flow = services.chatGPT.value?.flow { _ = await services.chatGPT.cancel(flow) }
    }
  }

  private func reset(_ address: BotroomAddress, _ body: String) async throws {
    var request = URLRequest(url: address.url("/__reset"))
    request.httpMethod = "POST"
    request.httpBody = Data(body.utf8)
    _ = try await URLSession.shared.data(for: request)
  }

  private func write(_ name: String, width: CGFloat = 460, height: CGFloat, _ scheme: ColorScheme, _ output: URL, stack: Bool = true, @ViewBuilder _ view: () -> some View) async throws {
    let preferences = TestPreferences()
    defer { preferences.remove() }
    let content = Group { if stack { NavigationStack { view() } } else { view() } }
    let host = NSHostingView(rootView: content.environment(\.colorScheme, scheme).foregroundStyle(Palette.foreground).tint(Palette.primary).defaultAppStorage(preferences.store))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<15 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    let frame = try #require(host.superview)
    let rep = try #require(frame.bitmapImageRepForCachingDisplay(in: frame.bounds))
    frame.cacheDisplay(in: frame.bounds, to: rep)
    let file = output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png")
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, try #require(rep.cgImage), nil)
    #expect(CGImageDestinationFinalize(destination))
  }
}
#endif

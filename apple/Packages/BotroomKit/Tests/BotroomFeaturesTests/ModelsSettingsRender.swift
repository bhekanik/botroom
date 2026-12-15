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

@MainActor @Suite(.serialized) struct ModelsSettingsRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["MODELS_OUTPUT"] != nil))
  func writesTheMacScreens() async throws {
    let env = ProcessInfo.processInfo.environment
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(env["MODELS_OUTPUT"]))
    let address = try BotroomAddress.parse(try #require(env["MODELS_ORIGIN"]), allowLoopbackHTTP: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture", name: "Alex", email: "alex@example.com")), cookie: "fixture", onSignedOut: {})
    let store = room.models
    await store.refresh()
    let value = try #require(store.value)
    for scheme in [ColorScheme.light, .dark] {
      try await write("models", height: 1500, scheme: scheme, to: output) {
        NavigationStack { ModelsSettingsView(room: room) }
      }
      try await write("picker", height: 640, scheme: scheme, to: output) {
        NavigationStack {
          ModelPicker(title: "Dreaming", entries: value.entries(current: [value.background[.dream]?.chosen]), special: "Automatic",
                      selection: nil, specialSelected: true, canChange: true) { _ in }
        }
      }
      try await write("chat-picker", height: 520, scheme: scheme, to: output) {
        NavigationStack { ConversationModelPicker(models: store, chatId: "chat-butler", providers: address.origin) { _ in } }
      }
    }
  }

  private func write(_ name: String, height: CGFloat, scheme: ColorScheme, to output: URL, @ViewBuilder _ view: () -> some View) async throws {
    let host = NSHostingView(rootView: view().environment(\.colorScheme, scheme).foregroundStyle(Palette.foreground).tint(Palette.primary))
    let window = OffscreenWindow(contentRect: NSRect(x: -20000, y: 0, width: 460, height: height), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<20 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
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

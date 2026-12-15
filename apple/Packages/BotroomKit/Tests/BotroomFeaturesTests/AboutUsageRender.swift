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

@MainActor @Suite(.serialized) struct AboutUsageRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["ABOUT_USAGE_OUTPUT"] != nil))
  func writesTheMacScreens() async throws {
    let env = ProcessInfo.processInfo.environment
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(env["ABOUT_USAGE_OUTPUT"]))
    let address = try BotroomAddress.parse(try #require(env["ABOUT_USAGE_ORIGIN"]), allowLoopbackHTTP: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let http = URLSessionHTTPClient()
    let about = AboutYouStore(address: address, cookie: "fixture", http: http, isCurrent: { true }, onSignedOut: {})
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture", name: "Alex", email: "alex@example.com")), cookie: "fixture", onSignedOut: {})
    let usage = room.usage
    await about.refresh()
    await usage.refresh()
    let names = try #require(usage.book).names
    let entry = try #require(about.value?.entries.first)
    let bots = names.bots.map { RosterBot(id: $0.key, name: $0.value, face: FaceRecord(body: "blob", color: "teal", eyes: "pill", eyeScale: 1)) }
    for scheme in [ColorScheme.light, .dark] {
      try await write("about-you", height: 1000, scheme: scheme, to: output) {
        NavigationStack { AboutYouView(settings: about, bots: bots, address: address) }
      }
      try await write("about-you-edit", width: 400, height: 260, scheme: scheme, to: output) { AboutYouEntrySheet(editor: .edit(entry), settings: about) }
      try await write("usage", height: 3000, scheme: scheme, to: output) {
        NavigationStack { UsageSettingsView(room: room) }
      }
      try await write("usage-table", height: 1500, scheme: scheme, to: output) {
        Form { UsageDayByDay(report: usage.book!.report, table: true) }.formStyle(.grouped)
      }
      try await write("usage-limit", width: 400, height: 240, scheme: scheme, to: output) { UsageEditorSheet(editor: .limit(source: "openrouter", capMicros: 40_000_000), settings: usage) }
      try await write("usage-fixed", width: 400, height: 280, scheme: scheme, to: output) { UsageEditorSheet(editor: .fixed, settings: usage) }
    }
  }

  private func write(_ name: String, width: CGFloat = 460, height: CGFloat, scheme: ColorScheme, to output: URL, @ViewBuilder _ view: () -> some View) async throws {
    let host = NSHostingView(rootView: view().environment(\.colorScheme, scheme).foregroundStyle(Palette.foreground).tint(Palette.primary))
    let window = NSWindow(contentRect: NSRect(x: -20000, y: 0, width: width, height: height), styleMask: [.titled, .closable], backing: .buffered, defer: false)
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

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

@MainActor @Suite(.serialized) struct TimezoneSettingsRender {
  private struct State: HTTPClient {
    func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
      HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[],"chats":[],"settings":{"timezone":"Europe/London"}},"meta":{"requestId":"fixture","contractVersion":"1"}}"#.utf8))
    }
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["TIMEZONE_OUTPUT"] != nil))
  func writesTheMacScreen() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["TIMEZONE_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      let store = TimezoneStore(address: try BotroomAddress.parse("room.example.com"), cookie: "fixture", http: State(), isCurrent: { true }, onSignedOut: {})
      let host = NSHostingView(rootView: NavigationStack { TimezoneSettingsView(settings: store) }
        .environment(\.colorScheme, scheme).foregroundStyle(Palette.foreground).tint(Palette.primary))
      let frame = NSRect(x: -20000, y: 0, width: 460, height: 420)
      let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable], backing: .buffered, defer: false)
      window.contentView = host
      window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
      window.orderFront(nil)
      defer { window.orderOut(nil); window.contentView = nil }
      for _ in 0..<20 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
      let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: rep)
      let image = try #require(rep.cgImage)
      let file = output.appending(path: "mac-timezone-\(scheme == .dark ? "dark" : "light").png")
      let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
      CGImageDestinationAddImage(destination, image, nil)
      #expect(CGImageDestinationFinalize(destination) && store.value == "Europe/London")
    }
  }
}
#endif

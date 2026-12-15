#if os(macOS)
import AppKit
import SwiftUI
import Testing
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct MessageContentDesignRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["MESSAGE_CONTENT_DESIGN_OUTPUT"] != nil))
  func writesPrototype() async throws {
    Typography.registerFonts()
    let folder = URL(filePath: try #require(ProcessInfo.processInfo.environment["MESSAGE_CONTENT_DESIGN_OUTPUT"]))
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      let host = NSHostingView(rootView: MessageContentPrototype().environment(\.colorScheme, scheme))
      let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: [.borderless], backing: .buffered, defer: false)
      window.contentView = host
      window.orderFront(nil)
      defer { window.orderOut(nil); window.contentView = nil }
      try await Task.sleep(for: .milliseconds(350))
      host.layoutSubtreeIfNeeded()
      let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: rep)
      try #require(rep.representation(using: .png, properties: [:])).write(to: folder.appending(path: "prototype-mac-\(scheme == .dark ? "dark" : "light").png"))
    }
  }
}
#endif

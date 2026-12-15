#if os(macOS)
import AppKit
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct NativeInputRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["NATIVE_INPUT_OUTPUT"] != nil))
  func capturesTheSystemSignInFieldsInBothThemes() async throws {
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["NATIVE_INPUT_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    Typography.registerFonts()
    let account = AccountStore(auth: AuthClient(), vault: MemorySessionVault(),
      profiles: MemoryProfileStore(StoredProfiles(lastAddress: try BotroomAddress.parse("botroom.example.com"))),
      currentBuild: "202611160000", allowLoopbackHTTP: false)
    for scheme in [ColorScheme.light, .dark] {
      let view = WelcomeView(store: account, notice: nil)
        .preferredColorScheme(scheme).foregroundStyle(Palette.foreground).tint(Palette.primary)
        .background(Palette.background)
      let host = NSHostingView(rootView: view)
      let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 760),
        styleMask: [.titled, .closable], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      window.contentView = host
      window.makeKeyAndOrderFront(nil)
      defer { window.close() }
      for _ in 0..<10 { try await Task.sleep(for: .milliseconds(50)) }
      host.layoutSubtreeIfNeeded()
      let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: bitmap)
      let image = try #require(bitmap.cgImage)
      let file = output.appending(path: "native-sign-in-\(scheme == .dark ? "dark" : "light").png")
      let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
      CGImageDestinationAddImage(destination, image, nil)
      #expect(CGImageDestinationFinalize(destination))
    }
  }
}
#endif

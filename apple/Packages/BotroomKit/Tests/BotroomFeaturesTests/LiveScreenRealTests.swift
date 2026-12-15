#if os(macOS)
import AppKit
import Foundation
import SwiftUI
import Testing
import WebKit
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["BOTROOM_REAL_LIVE_ORIGIN"] != nil))
struct LiveScreenRealTests {
  private static var environment: [String: String] { ProcessInfo.processInfo.environment }

  private func until(_ what: String, _ met: () async -> Bool) async throws {
    for _ in 0..<120 {
      if await met() { return }
      try await Task.sleep(for: .milliseconds(250))
    }
    Issue.record("Never happened: \(what)")
  }

  private func withComputer(_ use: (RoomStore, RosterBot, BotComputerStore) async throws -> Void) async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(Self.environment["BOTROOM_REAL_LIVE_ORIGIN"]), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: { Issue.record("Signed out.") })
    defer { room.endSession() }
    await room.read()
    let butler = try #require(room.bots.first { $0.name == "ButlerBot" })
    _ = try #require(await room.openChat(forBot: butler.id))
    let computer = room.botProfiles.computer(forBot: butler.id)
    await computer.refresh()
    try await use(room, butler, computer)
    await room.stop()
  }

  private func string(_ view: WKWebView, _ script: String) async throws -> String {
    try #require(try await view.evaluateJavaScript("String(\(script))") as? String)
  }

  @Test func theLiveScreenOpensWithItsOwnSocketAndNoCookieInTheWebView() async throws {
    try await withComputer { _, _, computer in
      let target = try #require(computer.value?.cloud?.live)
      #expect(target.mode == .watch)
      let controller = LiveScreenController(access: try #require(computer.liveAccess)) { Issue.record("Signed out.") }
      await controller.show(target)
      let view = try #require(controller.view)
      let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 480), styleMask: [.borderless], backing: .buffered, defer: false)
      window.contentView = view
      defer { controller.stop(); window.contentView = nil; window.close() }
      try await until("the page asked for a socket, and the server closed it in its own words") { controller.ended != nil }
      #expect(controller.ended == "The computer could not open its screen.")
      #expect(controller.phase == .showing)

      #expect(view.configuration.websiteDataStore.isPersistent == false)
      #expect(await view.configuration.websiteDataStore.httpCookieStore.allCookies().isEmpty, "no cookie ever reaches the web view")
      #expect(try await string(view, "window.origin") == "null")
      #expect(try await string(view, "(() => { try { return document.cookie } catch { return 'refused' } })()") == "refused")
      #expect(try await string(view, "location.href") == SealedDocument.address.absoluteString)
      #expect(try await string(view, "document.querySelectorAll('img').length") == "1", "the computer’s own viewer is on screen")

      _ = try? await view.evaluateJavaScript("location.href = 'https://example.com/'; 1")
      try await Task.sleep(for: .milliseconds(500))
      #expect(view.url == SealedDocument.address, "the view never leaves its document")

      await controller.reopen()
      #expect(controller.ended == nil)
      let again = try #require(controller.view)
      window.contentView = again
      try await until("a second socket opened after the first closed") { controller.ended != nil }
      #expect(controller.ended == "The computer could not open its screen.")
    }
  }

  @Test func aChatWithNoLiveScreenIsRefusedInTheServersWords() async throws {
    try await withComputer { room, butler, computer in
      let other = try #require(room.bots.first { $0.id != butler.id && $0.name == "PA" })
      let chat = try #require(await room.openChat(forBot: other.id))
      let access = LiveScreenAccess(access: computer.access, chatId: chat)
      guard case .refused(let words) = await access.document() else { Issue.record("A chat with no computer opened a screen"); return }
      #expect(!words.isEmpty && words != LiveScreenAccess.unreachable, "\(words)")
    }
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["LIVE_OUTPUT"] != nil))
  func writesTheMacLiveScreen() async throws {
    Typography.registerFonts()
    let output = URL(filePath: try #require(Self.environment["LIVE_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    try await withComputer { room, butler, computer in
      for scheme in [ColorScheme.light, .dark] {
        try await write("live-watch", scheme: scheme, to: output) {
          ComputerSheetView(sheet: .live(butler), name: butler.name, store: computer, address: room.profile.address)
        }
      }
    }
  }

  private func write(_ name: String, scheme: ColorScheme, to output: URL, @ViewBuilder _ view: () -> some View) async throws {
    let host = NSHostingView(rootView: view().environment(\.colorScheme, scheme).environment(\.appReduceMotion, true).environment(\.scenePhase, .active).foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(x: 0, y: 0, width: 1000, height: 880)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<40 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    if let web = Self.web(in: host) {
      let shot = try await web.takeSnapshot(configuration: nil)
      let place = web.convert(web.bounds, to: host)
      let drawn = host.isFlipped ? NSRect(x: place.minX, y: host.bounds.height - place.maxY, width: place.width, height: place.height) : place
      NSGraphicsContext.saveGraphicsState()
      NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
      shot.draw(in: drawn)
      NSGraphicsContext.restoreGraphicsState()
    }
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    try png.write(to: output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png"))
  }

  private static func web(in view: NSView) -> WKWebView? {
    if let found = view as? WKWebView { return found }
    for child in view.subviews { if let found = web(in: child) { return found } }
    return nil
  }
}
#endif

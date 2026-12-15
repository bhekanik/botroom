#if os(macOS)
import AppKit
import Foundation
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor @Suite struct NerdViewRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["BOTROOM_NERD_RENDER"] != nil))
  func writesProductionSettingsAndWorkRow() async throws {
    let folder = URL(filePath: try #require(ProcessInfo.processInfo.environment["BOTROOM_NERD_RENDER"]))
    Typography.registerFonts()
    let address = try BotroomAddress.parse("nerd.example.com")
    let profile = ConnectionProfile(address: address, account: Account(id: "render", name: "Alex Morgan", email: "design@example.com"))
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(profile: profile, cookie: "synthetic", client: RosterClient(http: NerdRenderHTTP()),
                         cache: RosterCache(base: directory), storageBase: directory, onSignedOut: {})
    let account = AccountStore(auth: AuthClient(http: NerdRenderHTTP()), vault: MemorySessionVault(), profiles: MemoryProfileStore(), currentBuild: "202611160000", allowLoopbackHTTP: false)
    await room.viewSettings.refresh()
    #expect(room.viewSettings.confirmed == true)
    for scheme in [ColorScheme.light, .dark] {
      let settings = AnyView(SettingsView(store: account, profile: profile, room: room).frame(width: 460, height: 420)
        .environment(\.colorScheme, scheme))
      try await capture(settings, to: folder.appending(path: "mac-production-appearance-\(scheme).png"))
      let work = TranscriptWork(runId: "render", summary: "Worked for 16 min · read 6 pages · made 1 page")
      let conversation = AnyView(VStack(alignment: .leading, spacing: 12) {
        TranscriptWorkRow(work: work, open: {})
        BotBubble(text: "A slower Saturday, with room to breathe. Keep the morning light and leave Sunday completely open.\n\n## A little room in the day\n\nCoffee, a walk, and a late lunch. I put the addresses in one page so you can keep your phone away.")
      }.padding(24).frame(width: 720).background(Palette.background).environment(\.colorScheme, scheme))
      try await capture(conversation, to: folder.appending(path: "mac-production-work-\(scheme).png"))
    }
  }

  private func capture(_ content: AnyView, to path: URL) async throws {
    let host = NSHostingView(rootView: content)
    let size = host.fittingSize
    let window = OffscreenWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = host
    window.orderFront(nil)
    defer { window.orderOut(nil) }
    try await Task.sleep(for: .milliseconds(800))
    host.layoutSubtreeIfNeeded()
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let data = try #require(bitmap.representation(using: .png, properties: [:]))
    try data.write(to: path)
    #expect(host.bounds.width == size.width)
    print("NERD-RENDER \(path.path) size=\(size)")
  }
}

private struct NerdRenderHTTP: HTTPClient {
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[],"chats":[],"viewer":{"owner":true},"viewSettings":{"nerdView":true}},"meta":{"requestId":"render","contractVersion":"1"}}"#.utf8))
  }
}
#endif

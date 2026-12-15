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

@MainActor @Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["BOTROOM_PASSKEY_CAPTURE"] != nil && ProcessInfo.processInfo.environment["BOTROOM_REAL_AUTH_ORIGIN"] != nil))
struct PasskeysMacRender {
  private struct Profiles: ProfileStore {
    let address: BotroomAddress
    func load() -> StoredProfiles { StoredProfiles(active: nil, lastAddress: address) }
    func save(_ profiles: StoredProfiles) throws {}
  }

  private struct Vault: SessionVault {
    func read(origin: String, accountId: String) throws -> String? { nil }
    func write(_ token: String, origin: String, accountId: String) throws {}
    func delete(origin: String, accountId: String) throws {}
  }

  @Test(arguments: [ColorScheme.light, .dark]) func theSignInStepAndDevices(_ scheme: ColorScheme) async throws {
    let env = ProcessInfo.processInfo.environment
    let output = URL(filePath: try #require(env["BOTROOM_PASSKEY_CAPTURE"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let address = try BotroomAddress.parse(try #require(env["BOTROOM_REAL_AUTH_ORIGIN"]), allowLoopbackHTTP: true)
    let name = scheme == .dark ? "dark" : "light"
    let preferences = TestPreferences()
    defer { preferences.remove() }

    let account = AccountStore(auth: AuthClient(), vault: Vault(), profiles: Profiles(address: address), currentBuild: "202612021200", allowLoopbackHTTP: true)
    try await shoot(WelcomeView(store: account, notice: nil), scheme: scheme, size: NSSize(width: 720, height: 760), to: output.appending(path: "mac-welcome-\(name).png"))

    guard case .signedIn(let person, let cookie) = await AuthClient().signIn(address, email: "owner@example.test", password: "correct horse battery") else {
      Issue.record("No sign-in."); return
    }
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(profile: ConnectionProfile(address: address, account: person), cookie: cookie, cache: RosterCache(base: directory), storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    await room.services.signIns.page.refresh()
    #expect(room.services.signIns.devices?.first?.current == true)
    try await shoot(NavigationStack { DevicesView(store: room.services.signIns) }.defaultAppStorage(preferences.store), scheme: scheme, size: NSSize(width: 720, height: 620),
                    to: output.appending(path: "mac-devices-\(name).png"))
    await AuthClient().signOut(address, cookie: cookie)
  }

  private func shoot<Content: View>(_ view: Content, scheme: ColorScheme, size: NSSize, to file: URL) async throws {
    let host = NSHostingView(rootView: view.environment(\.colorScheme, scheme).foregroundStyle(Palette.foreground).tint(Palette.primary).background(Palette.background))
    let frame = NSRect(origin: .zero, size: size)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<20 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    let image = try #require(rep.cgImage)
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
  }
}
#endif

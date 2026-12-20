#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct AttachmentsRender {
  private struct Profiles: ProfileStore {
    let profile: ConnectionProfile
    func load() -> StoredProfiles { StoredProfiles(active: profile, lastAddress: profile.address, allowServices: true) }
    func save(_ profiles: StoredProfiles) throws {}
  }

  private struct Vault: SessionVault {
    func read(origin: String, accountId: String) throws -> String? { "design-only" }
    func write(_ token: String, origin: String, accountId: String) throws {}
    func delete(origin: String, accountId: String) throws {}
  }

  private actor QuietStream: LiveStream {
    func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) {}
    func stop() {}
  }

  private struct Shot {
    let name: String
    var control: [String: Any] = [:]
    var files: [PickedFile] = []
    var words = ""
    var send = false
    var width: CGFloat = 1440
  }

  private static func photo(_ name: String, _ top: NSColor, _ bottom: NSColor, side: Int = 1200) -> PickedFile {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side * 3 / 4, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSGradient(starting: bottom, ending: top)?.draw(in: NSRect(x: 0, y: 0, width: side, height: side * 3 / 4), angle: 90)
    bottom.blended(withFraction: 0.4, of: .black)?.setFill()
    NSBezierPath(ovalIn: NSRect(x: side / 3, y: side / 8, width: side / 3, height: side / 2)).fill()
    NSGraphicsContext.restoreGraphicsState()
    return PickedFile(name: name, data: rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8])!, origin: .photo)
  }

  private static let fern = photo("IMG_0111.jpg", .systemTeal, .systemGreen)
  private static let pot = photo("Kitchen window, north side, late afternoon.jpg", .systemOrange, .systemBrown)
  private static let lease = PickedFile(name: "Lease agreement 2026.pdf", data: Data(repeating: 0x25, count: 1_840_000), origin: .file)
  private static let notes = PickedFile(name: "notes.txt", data: Data("Water on Sundays.".utf8), origin: .file)

  private static let shots: [Shot] = [
    Shot(name: "empty"),
    Shot(name: "uploading", control: ["uploadDelay": 30], files: [fern, lease]),
    Shot(name: "ready-no-words", files: [fern]),
    Shot(name: "four", files: [fern, pot, lease, notes], words: "Which of these can stay in the bathroom?"),
    Shot(name: "four-narrow", files: [fern, pot, lease, notes], words: "Which of these can stay in the bathroom?", width: 760),
    Shot(name: "failed", control: ["refuseUpload": ["Lease agreement 2026.pdf"]], files: [fern, lease], words: "Read the lease."),
    Shot(name: "too-many", files: [fern, pot, lease, notes, notes]),
    Shot(name: "working", control: ["working": true], files: [fern], words: "And this one?"),
    Shot(name: "sent", files: [fern, pot, lease], words: "Which of these can stay in the bathroom?", send: true),
    Shot(name: "sent-gone", control: ["sent": [["Read the lease again.", [["id": "gone", "name": "Lease agreement 2026.pdf", "mime": "application/pdf", "bytes": 10, "status": "expired"]]]]]),
  ]

  @Test(.enabled(if: ProcessInfo.processInfo.environment["ATTACHMENTS_OUTPUT"] != nil))
  func writesTheRealMacWindowForEveryAttachmentState() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["ATTACHMENTS_OUTPUT"]))
    let origin = ProcessInfo.processInfo.environment["ATTACHMENTS_ORIGIN"] ?? "http://127.0.0.1:35891"
    let only = ProcessInfo.processInfo.environment["ATTACHMENTS_ONLY"]?.split(separator: ",").map(String.init)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      for shot in Self.shots where only?.contains(shot.name) ?? true { try await render(shot, scheme: scheme, origin: origin, output: output) }
    }
  }

  private func render(_ shot: Shot, scheme: ColorScheme, origin: String, output: URL) async throws {
    var request = URLRequest(url: URL(string: origin + "/__scenario")!)
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: shot.control)
    _ = try await URLSession.shared.data(for: request)
    setenv("BOTROOM_FIXTURE_OPEN", "bot:butler", 1)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: "attachments-\(UUID().uuidString)", name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202612010000",
                               allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, cache: cache, reconnectGrace: .milliseconds(300),
                openStream: { address, cookie in LiveConnection(address: address, cookie: cookie) }, storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    defer { rooms.room?.endSession() }
    let host = NSHostingView(rootView: HomeView(store: account, profile: profile, rooms: rooms)
      .environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(x: -20000, y: 0, width: shot.width, height: 900)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.titlebarAppearsTransparent = true
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    try await settle(host, seconds: 3)
    let composer = try #require(rooms.room).composer(forBot: "butler")
    await composer.attachments.add(shot.files)
    composer.draft = shot.words
    try await settle(host, seconds: 2)
    if shot.send {
      await composer.send(working: false)
      try await settle(host, seconds: 3)
    }
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    let image = try #require(rep.cgImage)
    let file = output.appending(path: "mac-\(shot.name)-\(scheme == .dark ? "dark" : "light").png")
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
    composer.invalidate()
  }

  private func settle(_ host: NSView, seconds: Int) async throws {
    for _ in 0..<(seconds * 10) { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
  }
}
#endif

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

@MainActor @Suite(.serialized) struct MessageActionsRender {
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

  @Test(.enabled(if: ProcessInfo.processInfo.environment["MESSAGE_ACTIONS_OUTPUT"] != nil))
  func writesTheMacScreens() async throws {
    let env = ProcessInfo.processInfo.environment
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(env["MESSAGE_ACTIONS_OUTPUT"]))
    let origin = try #require(env["MESSAGE_ACTIONS_ORIGIN"])
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    #expect(["127.0.0.1", "localhost"].contains(address.origin.host ?? ""))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] { try await render(scheme, address: address, output: output) }
  }

  private func render(_ scheme: ColorScheme, address: BotroomAddress, output: URL) async throws {
    var reset = URLRequest(url: address.url("/__reset"))
    reset.httpMethod = "POST"
    reset.httpBody = Data("{}".utf8)
    _ = try await URLSession.shared.data(for: reset)
    setenv("BOTROOM_FIXTURE_OPEN", "bot:butler", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN") }
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let profile = ConnectionProfile(address: address, account: Account(id: "actions-\(UUID().uuidString)", name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "1", allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, cache: cache, storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    let room = try #require(rooms.room)
    defer { room.endSession() }
    let size = CGSize(width: 1180, height: 900)
    let (window, host) = show(HomeView(store: account, profile: profile, rooms: rooms), size, scheme)
    defer { window.orderOut(nil); window.contentView = nil }
    try await settle(host, 4)
    try write(host, "conversation", scheme, output)

    let bot = try #require(room.bots.first), chatId = try #require(room.chatIds[bot.id]), conversation = try #require(room.conversation(forBot: bot.id))
    let desk = MessageActionDesk()
    func context() -> MessageActionContext {
      MessageActionContext(bot: bot, chatId: chatId, room: room, conversation: conversation, composer: room.composer(forBot: bot.id), working: false, desk: desk)
    }
    let availability = context().availability
    let messages = try #require(conversation.window).messages
    let reply = try #require(messages.first { $0.id == availability.latestReply }), own = try #require(messages.first { $0.id == availability.latestOwn })
    #expect(context().items(for: reply).map(\.action) == [.regenerate, .saveMemory, .saveToLibrary, .copyLink, .regenerateWithModel])
    #expect(context().items(for: own).map(\.action) == [.edit])
    try await sheet(EditMessageSheet(message: own, context: context()), "edit", scheme, output)
    try await sheet(SaveMemorySheet(message: reply, context: context()), "memory", scheme, output)
    try await sheet(RegenerateModelSheet(message: reply, context: context()), "models", scheme, output)
    desk.notice = MessageActionNotice(text: "Saved Stay near the canal.md to the Library", follow: .init(label: "Open", tab: .library))
    try await sheet(MessageActionNoticeBar(context: context()).frame(width: 560, height: 80).background(Palette.background), "notice", scheme, output)

    await room.composer(forBot: bot.id).replyRetry.regenerate(reply)
    try await settle(host, 3)
    try write(host, "regenerated", scheme, output)
  }

  private func sheet(_ view: some View, _ name: String, _ scheme: ColorScheme, _ output: URL) async throws {
    let (window, host) = show(view, CGSize(width: 560, height: 560), scheme)
    defer { window.orderOut(nil); window.contentView = nil }
    try await settle(host, 2)
    try write(host.superview ?? host, name, scheme, output)
  }

  private func show(_ view: some View, _ size: CGSize, _ scheme: ColorScheme) -> (NSWindow, NSView) {
    let host = NSHostingView(rootView: view.environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(origin: CGPoint(x: -20000, y: 0), size: size)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    return (window, host)
  }

  private func settle(_ host: NSView, _ seconds: Int) async throws {
    for _ in 0..<(seconds * 10) { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
  }

  private func write(_ view: NSView, _ name: String, _ scheme: ColorScheme, _ output: URL) throws {
    let rep = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
    view.cacheDisplay(in: view.bounds, to: rep)
    let file = output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png")
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, try #require(rep.cgImage), nil)
    #expect(CGImageDestinationFinalize(destination))
  }
}
#endif

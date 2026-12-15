#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
import WebKit
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct SmallGapsRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["SMALL_GAPS_OUTPUT"] != nil))
  func writesTheMacScreens() async throws {
    let env = ProcessInfo.processInfo.environment
    Typography.registerFonts()
    let output = URL(filePath: try #require(env["SMALL_GAPS_OUTPUT"]))
    let address = try BotroomAddress.parse(try #require(env["SMALL_GAPS_ORIGIN"]), allowLoopbackHTTP: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")), cookie: "fixture", onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    await room.refreshHouseholdKeys()

    let carded = try #require(room.bots.first)
    _ = try #require(await room.openChat(forBot: carded.id))
    await room.conversation(forBot: carded.id)?.open()
    await room.composer(forBot: carded.id).ask("Show me days to follow up", working: false)?.value
    try await until { room.conversation(forBot: carded.id)?.window?.messages.contains { $0.output?.kind == .html } == true }

    let failing = try #require(room.bots.first { $0.name == "Researcher" })
    _ = try #require(await room.openChat(forBot: failing.id))
    await room.conversation(forBot: failing.id)?.open()
    await room.composer(forBot: failing.id).ask("Plan week", working: false)?.value
    try await until { room.conversation(forBot: failing.id)?.window?.messages.last?.failure != nil }
    try await until { await room.readConversationContext(botId: failing.id)?.doctor?.line(zone: nil) != nil }

    let searcher = try #require(room.bots.first { $0.name == "InvestBot" })
    _ = try #require(await room.openChat(forBot: searcher.id))
    await room.services.webSearch.page.refresh()
    await room.composer(forBot: searcher.id).ask("Search the web for search API prices", working: false)?.value
    try await until { await room.conversation(forBot: searcher.id)?.open(); return room.conversation(forBot: searcher.id)?.window?.searchSetups.isEmpty == false }

    let asker = try #require(room.bots.first { $0.name == "DevBot" })
    _ = try #require(await room.openChat(forBot: asker.id))
    await room.composer(forBot: asker.id).ask("Check the CI failures on main and summarise them.", working: false)?.value
    try await until { await room.read(); return room.runChats.contains { $0.kind == nil && room.canWrite(inThread: $0.id) } }
    let handoff = try #require(room.runChats.first { $0.kind == nil && room.canWrite(inThread: $0.id) })
    let helper = try #require(room.bots.first { $0.id == handoff.botId })
    await room.conversation(chatId: handoff.id).open()
    room.composer(forThread: handoff.id, botId: helper.id).draft = "Add the failing job names, please."

    for scheme in [ColorScheme.light, .dark] {
      try await write("search-setup", width: 760, height: 760, scheme, output, stack: false) { ConversationView(bot: searcher, room: room, account: nil) { EmptyView() } }
      try await write("handoff", width: 680, height: 720, scheme, output, stack: false) {
        WaitingThreadSheet(thread: WaitingThread(botId: helper.id, chatId: handoff.id), bot: helper, room: room, title: "\(helper.name) · hand-off")
      }
      try await write("household", height: 520, scheme, output) { HouseholdSharingView(room: room) }
      try await write("shortcuts", width: 520, height: 760, scheme, output, stack: false) { KeyboardShortcutsSheet() }
      try await write("card", width: 760, height: 760, scheme, output, stack: false) { ConversationView(bot: carded, room: room, account: nil) { EmptyView() } }
      try await write("doctor", width: 760, height: 620, scheme, output, stack: false) { ConversationView(bot: failing, room: room, account: nil) { EmptyView() } }
      if let chat = room.chatIds[carded.id] {
        try await write("thread", width: 680, height: 720, scheme, output, stack: false) {
          WaitingThreadSheet(thread: WaitingThread(botId: carded.id, chatId: chat), bot: carded, room: room, title: "\(carded.name) in Weekend", groupTitle: "Weekend")
        }
      }
      room.search.query = carded.name
      try await write("palette", width: 680, height: 620, scheme, output, stack: false) {
        SearchPalette(room: room, opener: SearchOpener(room: room, selection: .constant(nil), path: .constant([]), openURL: OpenURLAction { _ in .handled }, panels: PanelRequests()),
                      actions: PaletteCommands(room: room, openBot: carded.id, dark: scheme == .dark, newBot: {}, settings: {}, place: { _ in }, panel: {}, theme: {}, shortcuts: {}).actions) { _ in }
      }
      room.search.query = ""
    }
  }

  private func until(_ met: () async -> Bool) async throws {
    for _ in 0..<120 {
      if await met() { return }
      try await Task.sleep(for: .milliseconds(250))
    }
    Issue.record("Never happened")
  }

  private func write(_ name: String, width: CGFloat = 460, height: CGFloat, _ scheme: ColorScheme, _ output: URL, stack: Bool = true, @ViewBuilder _ view: () -> some View) async throws {
    let preferences = TestPreferences()
    defer { preferences.remove() }
    let content = Group { if stack { NavigationStack { view() } } else { view() } }
    let host = NSHostingView(rootView: content.environment(\.colorScheme, scheme).foregroundStyle(Palette.foreground).tint(Palette.primary).defaultAppStorage(preferences.store))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<40 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    var webs: [WKWebView] = []
    func collect(_ view: NSView) { if let web = view as? WKWebView { webs.append(web) }; view.subviews.forEach(collect) }
    collect(host)
    for (index, web) in webs.enumerated() {
      let picture = try await web.takeSnapshot(configuration: nil)
      let bitmap = try #require(picture.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:))?.representation(using: .png, properties: [:]))
      try bitmap.write(to: output.appending(path: "mac-\(name)-web\(index)-\(scheme == .dark ? "dark" : "light").png"))
    }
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

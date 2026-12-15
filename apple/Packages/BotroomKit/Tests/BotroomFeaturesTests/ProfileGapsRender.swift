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

@MainActor @Suite(.serialized) struct ProfileGapsRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["PROFILE_GAPS_OUTPUT"] != nil))
  func writesTheMacPanelAndSheets() async throws {
    let env = ProcessInfo.processInfo.environment
    Typography.registerFonts()
    let output = URL(filePath: try #require(env["PROFILE_GAPS_OUTPUT"]))
    let address = try BotroomAddress.parse(try #require(env["PROFILE_GAPS_ORIGIN"]), allowLoopbackHTTP: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")), cookie: "fixture", onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    await room.groups.read()
    let butler = try #require(room.bots.first { $0.name == "ButlerBot" })
    let invest = try #require(room.bots.first { $0.name == "InvestBot" })
    for bot in [butler, invest] { _ = await room.openChat(forBot: bot.id) }
    let new = room.groups.startNewGroup()
    await new.refresh()
    new.togglePerson("account:naledi")
    new.toggleBot(invest.id)
    new.text = "which train for Sam"
    await new.create()
    for _ in 0..<240 where room.attention.snapshot?.items.contains(where: { $0.groupId != nil }) != true {
      try await Task.sleep(for: .milliseconds(250))
      await room.read()
    }
    await room.groups.read()
    let skills = room.skills(forBot: butler.id)
    await skills.page.refresh()
    await room.services.mySkills.page.refresh()
    let skill = try #require(skills.value?.skills.first)
    for scheme in [ColorScheme.light, .dark] {
      let details = ProfileRoute()
      try await write("details", height: 2200, scheme, output, stack: false) { BotProfileView(bot: butler, room: room, route: details) {} }
      let work = ProfileRoute()
      work.tab = .work
      try await write("work", height: 700, scheme, output, stack: false) { BotProfileView(bot: invest, room: room, route: work) {} }
      try await write("skills", height: 900, scheme, output, stack: false) { BotSkillsSheet(botId: butler.id, name: butler.name, mine: true, room: room) }
      try await write("skill", height: 900, scheme, output) { BotSkillView(store: skills, id: skill.id, name: butler.name, mine: true) }
      try await write("skill-shared", height: 700, scheme, output) { BotSkillView(store: skills, id: skill.id, name: butler.name, mine: false) }
    }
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
    for _ in 0..<25 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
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

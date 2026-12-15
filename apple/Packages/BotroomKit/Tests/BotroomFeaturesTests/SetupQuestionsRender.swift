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

@MainActor @Suite(.serialized) struct SetupQuestionsRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["SETUP_OUTPUT"] != nil))
  func writesTheSetupCardAndTheProfileRow() async throws {
    let env = ProcessInfo.processInfo.environment
    Typography.registerFonts()
    let output = URL(filePath: try #require(env["SETUP_OUTPUT"]))
    let address = try BotroomAddress.parse(try #require(env["SETUP_ORIGIN"]), allowLoopbackHTTP: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")), cookie: "fixture", onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    await room.botProfiles.newBot.open()
    let face = FaceRecord(body: "blob", color: "green", eyes: "pill", eyeScale: 1)
    guard case .created(let botId) = await room.botProfiles.newBot.create(name: "Planner \(UUID().uuidString.prefix(4))", instructions: "", face: face) else {
      Issue.record("No bot"); return
    }
    #expect(await room.arrive(botId))
    let bot = try #require(room.bots.first { $0.id == botId })
    let chatId = try #require(room.chatIds[botId])
    let cards = room.cards(chatId: chatId)
    await cards.refresh()
    try #require(await cards.resumeSetup())
    let context = CardContext(store: cards, bot: bot, address: address, zone: .current, chatId: chatId)
    for scheme in [ColorScheme.light, .dark] { try await write("setup-question", height: 520, scheme, output) { DecisionCardRow(context: context, id: "setup") } }
    await cards.answer(try #require(cards.setup), .setup(.answer("Plan my week")))
    for scheme in [ColorScheme.light, .dark] { try await write("setup-second", height: 520, scheme, output) { DecisionCardRow(context: context, id: "setup") } }
    await cards.answer(try #require(cards.setup), .setup(.pause))
    for scheme in [ColorScheme.light, .dark] {
      try await write("setup-profile", width: 340, height: 900, scheme, output) { BotProfileView(bot: bot, room: room, route: ProfileRoute()) {} }
    }
    #expect(await cards.resumeSetup())
    for _ in 0..<2 { await cards.answer(try #require(cards.setup), .setup(.skip)) }
    for scheme in [ColorScheme.light, .dark] { try await write("setup-review", height: 420, scheme, output) { DecisionCardRow(context: context, id: "setup") } }
    let conflict = try conflictCard(botId: botId, chatId: chatId)
    for scheme in [ColorScheme.light, .dark] {
      try await write("setup-conflict", height: 520, scheme, output) {
        DecisionCardView(card: conflict, bot: bot, activity: CardActivity(), held: false, timeZone: .current, address: address, botId: botId, chatId: chatId, moreAfter: 0,
                         answer: { _, _ in }, checkAgain: {}, askChange: { _ in }, entry: "", keep: { _ in }, respond: { _ in }, saveSecret: { _ in })
      }
    }
    var refused = CardActivity()
    refused.notice = .refused("Setup revision changed. Refresh before editing; your draft is retained.")
    let question = try #require(cards.setup)
    for scheme in [ColorScheme.light, .dark] {
      try await write("setup-refused", height: 420, scheme, output) {
        DecisionCardView(card: question, bot: bot, activity: refused, held: false, timeZone: .current, address: address, botId: botId, chatId: chatId, moreAfter: 0,
                         answer: { _, _ in }, checkAgain: {}, askChange: { _ in }, entry: "", keep: { _ in }, respond: { _ in }, saveSecret: { _ in })
      }
    }
    await cards.answer(try #require(cards.setup), .setup(.save))
  }

  private func conflictCard(botId: String, chatId: String) throws -> DecisionCard {
    let setup: [String: Any] = ["botId": botId, "introChatId": chatId, "editorChatId": chatId, "status": "active", "step": 3, "revision": 9, "baseRevision": 0, "base": "",
                                "questions": [], "question": NSNull(), "answers": ["job": "Plan my week"], "introduction": "", "brief": "Job: Plan my week",
                                "currentResponsibility": "Keep my calendar tidy and flag clashes.", "currentRevision": 2, "conflict": true]
    let data: [String: Any] = ["bots": [["id": botId, "name": "Planner", "access": ["mine": true]]], "onboarding": setup, "viewer": ["owner": true]]
    return try #require(DecisionCardSet.decode(JSONSerialization.data(withJSONObject: ["data": data]))?.setup)
  }

  private func write(_ name: String, width: CGFloat = 560, height: CGFloat, _ scheme: ColorScheme, _ output: URL, @ViewBuilder _ view: () -> some View) async throws {
    let preferences = TestPreferences()
    defer { preferences.remove() }
    let content = view().padding(16).frame(width: width, height: height, alignment: .top).background(Palette.background)
    let host = NSHostingView(rootView: content.environment(\.colorScheme, scheme).foregroundStyle(Palette.foreground).tint(Palette.primary).defaultAppStorage(preferences.store))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<15 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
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

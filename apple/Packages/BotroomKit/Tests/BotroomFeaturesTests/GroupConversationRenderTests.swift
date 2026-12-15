#if DEBUG && os(macOS)
import Foundation
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures
#if os(macOS)
import AppKit
#else
import UIKit
#endif

@MainActor @Suite(.serialized)
struct GroupConversationRenderTests {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["BOTROOM_GROUP_PREVIEW"] != nil),
        .timeLimit(.minutes(1)), arguments: [ColorScheme.light, .dark], [DynamicTypeSize.large, .accessibility3])
  func groupQuoteAndRecipientComposerFitTheNativeWindow(scheme: ColorScheme, typeSize: DynamicTypeSize) async throws {
    let output = try #require(ProcessInfo.processInfo.environment["BOTROOM_GROUP_PREVIEW"])
    Typography.registerFonts()
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = GroupRenderHTTP()
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("groups.example.com"),
      account: Account(id: "group-render", name: "BK", email: "reader@example.com")), cookie: "fixture",
      client: RosterClient(http: http), cache: RosterCache(base: folder), storageBase: folder, groups: GroupClient(http: http), onSignedOut: {})
    await room.read(); await room.groups.read()
    let group = try #require(room.groups.summaries.first)
    let store = try #require(room.groups.conversation(for: group.id))
    await store.open()
    let source = try #require(store.conversation?.items.last(where: { $0.kind == .bot }))
    store.draft = "Let’s keep lunch at one."
    store.reply(to: source, authorName: "Chef")
    let content = NavigationStack { GroupConversationView(group: group, room: room) }
      .environment(\.colorScheme, scheme).environment(\.scenePhase, .active)
      .environment(\.appReduceMotion, true).environment(\.facesPaused, true).dynamicTypeSize(typeSize)
      .foregroundStyle(Palette.foreground).tint(Palette.primary)
    let host = NSHostingView(rootView: content)
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 620, height: 800), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    window.contentView = host; window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil; room.endSession() }
    try await Task.sleep(for: .milliseconds(900))
    #expect(store.draft == "Let’s keep lunch at one.")
    #expect(store.replyTo?.target.entryId == source.id)
    #expect(store.canSend)
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    let image = try #require(rep.representation(using: .png, properties: [:]))
    let platform = "mac"
    let path = URL(filePath: output).appending(path: "\(platform)-group-\(scheme)-\(typeSize).png")
    try FileManager.default.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true)
    try image.write(to: path)
    print("GROUP-RENDER \(path.path)")
  }
}

#endif

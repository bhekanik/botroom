#if DEBUG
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
struct MessageReactionPlacementTests {
  @Test(.timeLimit(.minutes(1)), arguments: [DynamicTypeSize.large])
  func reactionsKeepTheReadersMessageInPlace(typeSize: DynamicTypeSize) async throws {
    Typography.registerFonts()
    let http = ReactionPlacementHTTP()
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("placement.example.com"),
                                                    account: Account(id: "placement", name: "Reader", email: "reader@example.com")),
                         cookie: "fixture", client: RosterClient(http: http), cache: RosterCache(base: directory),
                         transcripts: TranscriptClient(http: http), commands: CommandClient(http: http), storageBase: directory,
                         onSignedOut: {})
    await room.read()
    let conversation = try #require(room.conversation(forBot: "placement"))
    await conversation.open()
    let anchor = try #require(conversation.window?.messages.first { $0.entryId == "13" })
    conversation.readingAnchor = anchor.id
    #if os(macOS)
    conversation.readingAnchorOffset = -17
    #else
    conversation.readingAnchorOffset = 17
    #endif
    let bot = try #require(room.bots.first)
    let interactions = room.interactions(chatId: conversation.chatId)
    let messages = try #require(conversation.window?.messages)
    let targets = messages.compactMap(\.reference)
    let reference = try #require(anchor.reference)
    #expect(targets.count == 36)
    let probe = TranscriptScrollProbe()
    let content = NavigationStack { ConversationView(bot: bot, room: room) }
      .environment(\.appReduceMotion, true)
      .environment(\.transcriptScrollProbe, probe)
      .dynamicTypeSize(typeSize)

    #if os(macOS)
    let host = NSHostingView(rootView: content)
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 560, height: 650),
                          styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    window.contentView = host
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil; room.endSession() }
    func position() throws -> CGFloat {
      let frame = try #require(probe.rowFrames[anchor.id])
      let viewport = try #require(probe.viewportFrame)
      #expect(frame.intersects(viewport), "The reader's message must stay visible.")
      return frame.minY - viewport.minY
    }
    #else
    let host = UIHostingController(rootView: content)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; room.endSession() }
    func descendants(_ view: UIView) -> [UIView] { view.subviews.flatMap { [$0] + descendants($0) } }
    func position() throws -> CGFloat {
      let collection = try #require(descendants(host.view).compactMap { $0 as? UICollectionView }.first)
      let source = try #require(collection.dataSource as? UICollectionViewDiffableDataSource<Int, String>)
      let path = try #require(source.indexPath(for: "row:\(anchor.id)"))
      let frame = try #require(collection.layoutAttributesForItem(at: path)?.frame)
      #expect(frame.intersects(collection.bounds), "The reader's message must stay visible.")
      return frame.minY - collection.contentOffset.y - collection.adjustedContentInset.top
    }
    #endif

    #if os(macOS)
    let deadline = ContinuousClock.now.advanced(by: .seconds(5))
    while ContinuousClock.now < deadline {
      if let frame = probe.rowFrames[anchor.id], let viewport = probe.viewportFrame,
         abs(frame.minY - viewport.minY + 17) < 1 { break }
      try await Task.sleep(for: .milliseconds(50))
    }
    #else
    try await Task.sleep(for: .seconds(1))
    #endif
    let initial = try position()
    #expect(abs(initial + 17) < 1, "The control must start partway through the selected message.")
    for present in [true, false] {
      await http.showReactions(present)
      await interactions.read(targets)
      #expect(interactions.messages[reference]?.reactions.count == (present ? 6 : 0))
      try await Task.sleep(for: .milliseconds(600))
      let after = try position()
      print("REACTION-PLACEMENT type=\(typeSize) present=\(present) before=\(initial) after=\(after)")
      #expect(abs(after - initial) < 1, "Reaction synchronization must not shift the message being read.")
    }
  }
}

private actor ReactionPlacementHTTP: HTTPClient {
  private var present = false
  func showReactions(_ value: Bool) { present = value }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let data: [String: Any]
    if request.url?.path == "/api/v1/state" {
      data = ["bots": [["id": "placement", "name": "Placement fixture"]],
              "chats": [["id": "conversation", "botId": "placement", "archived": false]]]
    } else if request.url?.path.hasSuffix("/message-interactions/read") == true {
      guard let body = request.httpBody,
            let input = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
            let targets = input["targets"] as? [[String: Any]] else { throw .unreachable }
      let reactions: [[String: Any]] = present ? ["👍", "❤️", "😂", "😮", "😢", "🙏"].enumerated().map { index, emoji in
        ["emoji": emoji, "count": index + 1, "mine": index == 0]
      } : []
      data = ["messages": targets.map { ["target": $0, "revision": present ? 1 : 2, "reactions": reactions] }]
    } else if request.url?.path.hasSuffix("/transcript") == true {
      let entries: [[String: Any]] = (1...36).map { id in
        ["id": id, "model": [["role": id.isMultiple(of: 2) ? "user" : "assistant",
          "content": "Message \(id). Keep this reading point steady while reactions from another client arrive.",
          "messageTarget": ["entryId": String(id), "messageIndex": 0], "timestamp": 1_700_000_000_000]]]
      }
      data = ["entries": entries, "window": ["start": 0, "total": 36, "firstId": 1, "lastId": 36, "hasEarlier": false, "hasLater": false]]
    } else { throw .unreachable }
    guard let body = try? JSONSerialization.data(withJSONObject: ["data": data,
      "meta": ["requestId": "00000000-0000-0000-0000-000000000001", "contractVersion": "1"]]) else { throw .unreachable }
    return HTTPResult(status: 200, headers: ["content-type": "application/json"], body: body)
  }
}
#endif

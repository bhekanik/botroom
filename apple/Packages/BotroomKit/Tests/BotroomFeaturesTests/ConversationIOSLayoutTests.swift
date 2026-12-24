#if os(iOS) && DEBUG
import Foundation
import BotroomFaces
import SwiftUI
import Synchronization
import Testing
import UIKit
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor @Suite(.serialized)
struct ConversationIOSLayoutTests {
  @Test(.timeLimit(.minutes(1)), arguments: ["user", "assistant"] + (ProcessInfo.processInfo.environment["BOTROOM_LAYOUT_TRANSCRIPT"] == nil ? [] : ["recorded"]), [false, true])
  func tallMessageAndConfirmedReplyRemainResponsive(tallRole: String, reduced: Bool) async throws {
    let savedMotion = UserDefaults.standard.object(forKey: MotionPreference.storageKey)
    UserDefaults.standard.set(reduced, forKey: MotionPreference.storageKey)
    defer { UserDefaults.standard.set(savedMotion, forKey: MotionPreference.storageKey) }
    Typography.registerFonts()
    let fixture = try IOSLayoutFixture(tallRole: tallRole)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse("layout.example.com")
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "layout", name: "Layout", email: "layout@example.com")),
                         cookie: "fixture", client: RosterClient(http: fixture), cache: RosterCache(base: directory),
                         transcripts: TranscriptClient(http: fixture), commands: CommandClient(http: fixture), storageBase: directory,
                         onSignedOut: {})
    await room.read()
    let store = try #require(room.conversation(forBot: "layout-bot"))
    await store.open()
    store.readingAnchor = try #require(store.window?.messages.first?.id)
    store.readingAnchorOffset = 0
    let bot = try #require(room.bots.first)
    let probe = TranscriptScrollProbe()
    let view = NavigationStack { ConversationView(bot: bot, room: room) }
      .modifier(MotionPreferences())
      .dynamicTypeSize(tallRole == "assistant" && reduced ? .accessibility3 : .large)
      .environment(\.transcriptScrollProbe, probe)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    let host = UIHostingController(rootView: view)
    let heartbeat = LayoutHeartbeat()
    let timer = Timer(timeInterval: 0.1, repeats: true) { _ in heartbeat.beat() }
    RunLoop.main.add(timer, forMode: .common)
    defer { timer.invalidate() }
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; store.close() }
    for _ in 0..<15 { try await Task.sleep(for: .milliseconds(100)) }
    #expect(store.phase == .loaded)
    #expect(store.window?.messages.count == fixture.messageCount)
    let scroll = try #require(descendants(host.view).compactMap { $0 as? UIScrollView }.max { $0.bounds.height < $1.bounds.height })
    #expect(scroll.contentSize.height > scroll.bounds.height)

    let beforeJump = scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.contentOffset.y - scroll.bounds.height
    print("IOS-LAYOUT reading role=\(tallRole) reduced=\(reduced) below=\(beforeJump)")
    #expect(beforeJump > 80, "The Jump test must start above the latest messages.")
    if beforeJump > scroll.bounds.height {
      #expect(probe.jumpVisible?() == true, "The viewport must publish the state that shows Jump.")
    }
    let jump = try #require(probe.jump)
    print("IOS-LAYOUT jump role=\(tallRole)")
    jump()
    try await Task.sleep(for: .milliseconds(500))
    let jumpBelow = scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.contentOffset.y - scroll.bounds.height
    print("IOS-LAYOUT after-jump role=\(tallRole) below=\(jumpBelow)")
    #expect(jumpBelow.isFinite && jumpBelow < 80, "Jump must reach the bottom.")

    fixture.appendReply()
    await store.sync()
    for _ in 0..<15 { try await Task.sleep(for: .milliseconds(100)) }
    #expect(store.window?.messages.last?.text == "Existing reply received.")
    let below = scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.contentOffset.y - scroll.bounds.height
    print("IOS-LAYOUT role=\(tallRole) content=\(scroll.contentSize) offset=\(scroll.contentOffset) below=\(below)")
    #expect(below.isFinite && below < 80, "A confirmed reply must remain visible at the bottom.")
    heartbeat.beat()
    #expect(heartbeat.maximumGap < 1, "Transcript layout blocked the main queue for more than one second.")
  }

  @Test(.timeLimit(.minutes(1)), arguments: [(id: "120", offset: 17.0), (id: "50", offset: -17.0)])
  func prependNewReplyAndReopenKeepTheReadingAnchor(placement: (id: String, offset: Double)) async throws {
    Typography.registerFonts()
    let fixture = try IOSPagingFixture()
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("layout.example.com"),
                                                   account: Account(id: "layout", name: "Layout", email: "layout@example.com")),
                         cookie: "fixture", client: RosterClient(http: fixture), cache: RosterCache(base: directory),
                         transcripts: TranscriptClient(http: fixture), commands: CommandClient(http: fixture), storageBase: directory,
                         onSignedOut: {})
    await room.read()
    let store = try #require(room.conversation(forBot: "layout-bot"))
    await store.open()
    let anchor = try #require(store.window?.messages.first { $0.entryId == placement.id })
    store.readingAnchor = anchor.id
    store.readingAnchorOffset = placement.offset
    let bot = try #require(room.bots.first)
    func show() -> (UIWindow, UIHostingController<AnyView>) {
      let host = UIHostingController(rootView: AnyView(NavigationStack { ConversationView(bot: bot, room: room) }.environment(\.scenePhase, .active)))
      let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
      window.rootViewController = host
      window.makeKeyAndVisible()
      return (window, host)
    }
    func anchorY(_ view: UIView) throws -> CGFloat {
      let collection = try #require(descendants(view).compactMap { $0 as? UICollectionView }.first)
      let source = try #require(collection.dataSource as? UICollectionViewDiffableDataSource<Int, String>)
      let path = try #require(source.indexPath(for: "row:\(anchor.id)"))
      let frame = try #require(collection.layoutAttributesForItem(at: path)?.frame)
      return frame.minY - collection.contentOffset.y - collection.adjustedContentInset.top
    }
    let first = show()
    defer { first.0.isHidden = true; first.0.rootViewController = nil }
    try await Task.sleep(for: .seconds(1))
    let start = try anchorY(first.1.view)
    #expect(abs(start + placement.offset) < 1)
    await store.loadEarlier()
    try await Task.sleep(for: .milliseconds(800))
    #expect(store.window?.messages.count == 150)
    #expect(abs(try anchorY(first.1.view) - start) < 1, "Prepending must keep the same row and offset.")
    fixture.appendReply()
    await store.sync()
    try await Task.sleep(for: .milliseconds(800))
    #expect(store.window?.messages.count == 151)
    #expect(abs(try anchorY(first.1.view) - start) < 1, "A new reply must not move a reader above the bottom.")
    first.1.rootView = AnyView(EmptyView())
    try await Task.sleep(for: .milliseconds(200))
    first.0.isHidden = true
    first.0.rootViewController = nil
    let reopened = show()
    defer { reopened.0.isHidden = true; reopened.0.rootViewController = nil; store.close() }
    try await Task.sleep(for: .seconds(1))
    #expect(abs(try anchorY(reopened.1.view) - start) < 1, "Reopening must restore the reading offset.")
  }

  private func descendants(_ view: UIView) -> [UIView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  @Test(.timeLimit(.minutes(1)), arguments: ["user", "assistant"])
  func deepOffsetInsideATallRowRemainsVisible(tallRole: String) async throws {
    let fixture = try IOSLayoutFixture(tallRole: tallRole)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = try makeRoom(fixture, directory: directory)
    await room.read()
    let store = try #require(room.conversation(forBot: "layout-bot"))
    await store.open()
    let message = try #require(store.window?.messages.first { $0.entryId == "13" })
    store.readingAnchor = message.id
    store.readingAnchorOffset = 3_000
    let bot = try #require(room.bots.first)
    let host = UIHostingController(rootView: NavigationStack { ConversationView(bot: bot, room: room) })
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; store.close() }
    try await Task.sleep(for: .seconds(1))
    let collection = try #require(descendants(host.view).compactMap { $0 as? UICollectionView }.first)
    print("IOS-RESTORE role=\(tallRole) content=\(collection.contentSize) offset=\(collection.contentOffset) visible=\(collection.indexPathsForVisibleItems.count)")
    #expect(!collection.indexPathsForVisibleItems.isEmpty, "An offset inside a tall row must not produce a blank viewport.")
    let source = try #require(collection.dataSource as? UICollectionViewDiffableDataSource<Int, String>)
    let path = try #require(source.indexPath(for: "row:\(message.id)"))
    let frame = try #require(collection.layoutAttributesForItem(at: path)?.frame)
    #expect(abs(frame.minY - collection.contentOffset.y - collection.adjustedContentInset.top + 3_000) < 1)
  }

  @Test(.timeLimit(.minutes(1)))
  func reopeningAtTheBottomKeepsFollowingReplies() async throws {
    let fixture = try IOSLayoutFixture(tallRole: "user", longReply: true)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = try makeRoom(fixture, directory: directory)
    await room.read()
    let store = try #require(room.conversation(forBot: "layout-bot"))
    let bot = try #require(room.bots.first)
    let content = AnyView(NavigationStack { ConversationView(bot: bot, room: room) })
    let host = UIHostingController(rootView: content)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; store.close() }
    try await Task.sleep(for: .seconds(1))
    host.rootView = AnyView(EmptyView())
    try await Task.sleep(for: .milliseconds(200))
    let reopened = UIHostingController(rootView: content)
    window.rootViewController = reopened
    try await Task.sleep(for: .milliseconds(400))
    fixture.appendReply()
    await store.sync()
    try await Task.sleep(for: .milliseconds(700))
    #expect(store.window?.messages.last?.text.hasSuffix("Existing reply received.") == true)
    let scroll = try #require(descendants(reopened.view).compactMap { $0 as? UICollectionView }.first)
    let below = scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.contentOffset.y - scroll.bounds.height
    print("IOS-REOPEN below=\(below)")
    #expect(abs(below) < 1, "A reader who left at the bottom must still follow a new reply after reopening.")
  }

  @Test(.timeLimit(.minutes(1)))
  func aSendFromAPlaceAboveTheEndShowsTheNewMessage() async throws {
    let savedMotion = UserDefaults.standard.object(forKey: MotionPreference.storageKey)
    UserDefaults.standard.set(true, forKey: MotionPreference.storageKey)
    defer { UserDefaults.standard.set(savedMotion, forKey: MotionPreference.storageKey) }
    Typography.registerFonts()
    let fixture = try IOSLayoutFixture(tallRole: "assistant")
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = try makeRoom(fixture, directory: directory)
    await room.read()
    let store = try #require(room.conversation(forBot: "layout-bot"))
    await store.open()
    store.readingAnchor = try #require(store.window?.messages.first?.id)
    store.readingAnchorOffset = 0
    let bot = try #require(room.bots.first)
    let probe = TranscriptScrollProbe()
    let host = UIHostingController(rootView: NavigationStack { ConversationView(bot: bot, room: room) }
      .modifier(MotionPreferences())
      .environment(\.transcriptScrollProbe, probe))
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; store.close() }
    try await Task.sleep(for: .seconds(1))
    let collection = try #require(descendants(host.view).compactMap { $0 as? UICollectionView }.first)
    func below() -> CGFloat {
      collection.contentSize.height + collection.adjustedContentInset.bottom - collection.contentOffset.y - collection.bounds.height
    }
    #expect(below() > collection.bounds.height, "The reader must start more than a screen above the end.")

    let send = try #require(room.composer(forBot: "layout-bot").ask("Follow this send", working: false))
    await send.value
    try await Task.sleep(for: .milliseconds(700))
    #expect(room.composer(forBot: "layout-bot").outgoing.map(\.text) == ["Follow this send"])
    print("IOS-SEND below=\(below())")
    #expect(below() < 80, "A send must scroll to the new message.")
    #expect(probe.jumpVisible?() == false)
  }

  private func makeRoom(_ client: any HTTPClient, directory: URL) throws -> RoomStore {
    RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("layout.example.com"),
                                         account: Account(id: "layout", name: "Layout", email: "layout@example.com")),
              cookie: "fixture", client: RosterClient(http: client), cache: RosterCache(base: directory),
              transcripts: TranscriptClient(http: client), commands: CommandClient(http: client), storageBase: directory,
              onSignedOut: {})
  }

  @Test(.timeLimit(.minutes(1)))
  func transcriptCanShrinkDuringAnAnimatedJump() async throws {
    let savedMotion = UserDefaults.standard.object(forKey: MotionPreference.storageKey)
    UserDefaults.standard.set(false, forKey: MotionPreference.storageKey)
    defer { UserDefaults.standard.set(savedMotion, forKey: MotionPreference.storageKey) }
    let fixture = try IOSLayoutFixture(tallRole: "user")
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = try makeRoom(fixture, directory: directory)
    await room.read()
    let store = try #require(room.conversation(forBot: "layout-bot"))
    await store.open()
    let bot = try #require(room.bots.first)
    let rows = TranscriptRow.rows(try #require(store.window?.messages), calendar: .current)
    store.readingAnchor = try #require(store.window?.messages.first?.id)
    let probe = TranscriptScrollProbe()
    func content(_ rows: [TranscriptRow]) -> some View {
      IOSConversationTranscript(conversation: store, bot: bot, live: true, composer: nil, working: false,
                                rows: rows, rowContent: { AnyView(TranscriptRowView(row: $0, bot: bot)) },
                                outgoingContent: { _ in AnyView(EmptyView()) }, statusContent: { AnyView(EmptyView()) })
        .modifier(MotionPreferences())
        .environment(\.transcriptScrollProbe, probe)
    }
    let host = UIHostingController(rootView: content(rows))
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; store.close() }
    try await Task.sleep(for: .seconds(1))
    let jump = try #require(probe.jump)
    jump()
    try await Task.sleep(for: .milliseconds(30))
    let collection = try #require(descendants(host.view).compactMap { $0 as? UICollectionView }.first)
    #expect(collection.layer.animationKeys()?.isEmpty == false, "The snapshot must change while Jump is animated.")
    host.rootView = content(Array(rows.prefix(2)))
    try await Task.sleep(for: .milliseconds(500))
    let source = try #require(collection.dataSource as? UICollectionViewDiffableDataSource<Int, String>)
    #expect(source.snapshot().numberOfItems == 3)
    let below = collection.contentSize.height + collection.adjustedContentInset.bottom - collection.contentOffset.y - collection.bounds.height
    #expect(below < 80, "Jump must use the new last row after a snapshot shrinks.")
  }

  @Test(.timeLimit(.minutes(1)))
  func filteredTailLoadsTheOlderVisibleMessages() async throws {
    let fixture = try IOSPagingFixture(emptyTail: true)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("layout.example.com"),
                                                   account: Account(id: "layout", name: "Layout", email: "layout@example.com")),
                         cookie: "fixture", client: RosterClient(http: fixture), cache: RosterCache(base: directory),
                         transcripts: TranscriptClient(http: fixture), commands: CommandClient(http: fixture), storageBase: directory,
                         onSignedOut: {})
    await room.read()
    let store = try #require(room.conversation(forBot: "layout-bot"))
    let bot = try #require(room.bots.first)
    let host = UIHostingController(rootView: NavigationStack { ConversationView(bot: bot, room: room) })
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; store.close() }
    for _ in 0..<30 {
      if store.window?.messages.count == 50 { break }
      try await Task.sleep(for: .milliseconds(100))
    }
    #expect(store.window?.messages.count == 50)
    #expect(store.window?.hasEarlier == false)
    #expect(fixture.beforeReads == 1)
  }

  @Test(.timeLimit(.minutes(1)))
  func reopeningAfterClearingAnUnreadReplyOpensAtLatest() async throws {
    Typography.registerFonts()
    let fixture = try IOSUnreadReopenFixture()
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("layout.example.com"),
                                                    account: Account(id: "layout", name: "Layout", email: "layout@example.com")),
                         cookie: "fixture", client: RosterClient(http: fixture), cache: RosterCache(base: directory),
                         transcripts: TranscriptClient(http: fixture), commands: CommandClient(http: fixture), storageBase: directory,
                         onSignedOut: {})
    await room.read()
    #expect(room.openWaiting(botId: "layout-bot") == nil)
    let store = try #require(room.conversation(forBot: "layout-bot"))
    let bot = try #require(room.bots.first)
    func show() -> (UIWindow, UIHostingController<AnyView>) {
      let host = UIHostingController(rootView: AnyView(NavigationStack { ConversationView(bot: bot, room: room) }.environment(\.scenePhase, .active)))
      let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
      window.rootViewController = host
      window.makeKeyAndVisible()
      return (window, host)
    }
    var first: (UIWindow, UIHostingController<AnyView>)? = show()
    defer { first?.0.isHidden = true; first?.0.rootViewController = nil }
    for _ in 0..<40 where store.attention?.earlierUnreadCount != 1 { try await Task.sleep(for: .milliseconds(100)) }
    #expect(store.attention?.earlierUnreadCount == 1)
    #expect(fixture.readReceipts.isEmpty, "A reply above the view stays unread.")
    let opened = try #require(descendants(first!.1.view).compactMap { $0 as? UICollectionView }.first)
    let openedBelow = opened.contentSize.height + opened.adjustedContentInset.bottom - opened.contentOffset.y - opened.bounds.height
    #expect(openedBelow.isFinite && openedBelow < 80, "A conversation with unread replies opens at its latest message, not \(openedBelow)pt above.")
    let target = try #require(store.attention?.showFirstUnread())
    await store.revealUnread(target)
    for _ in 0..<40 {
      if fixture.readReceipts.contains(50) && room.attention.snapshot?.firstUnreadReply(chatId: "layout") == nil { break }
      try await Task.sleep(for: .milliseconds(100))
    }
    #expect(fixture.readReceipts.contains(50))
    #expect(room.attention.snapshot?.firstUnreadReply(chatId: "layout") == nil)
    #expect(room.bots.first?.roster?.signal == nil)
    let firstCollection = try #require(descendants(first!.1.view).compactMap { $0 as? UICollectionView }.first)
    let firstBelow = firstCollection.contentSize.height + firstCollection.adjustedContentInset.bottom - firstCollection.contentOffset.y - firstCollection.bounds.height
    #expect(firstBelow > 80)
    first?.0.isHidden = true
    first?.0.rootViewController = nil
    first = nil
    try await Task.sleep(for: .milliseconds(400))
    #expect(store.readingAnchor == nil)
    #expect(room.openWaiting(botId: "layout-bot") == nil)
    #expect(!store.landsOnTarget)
    let second = show()
    defer { second.0.isHidden = true; second.0.rootViewController = nil; store.close() }
    try await Task.sleep(for: .seconds(1))
    let secondCollection = try #require(descendants(second.1.view).compactMap { $0 as? UICollectionView }.first)
    let secondBelow = secondCollection.contentSize.height + secondCollection.adjustedContentInset.bottom - secondCollection.contentOffset.y - secondCollection.bounds.height
    #expect(secondBelow.isFinite && secondBelow < 80, "Reopening after the unread reply was marked read must land at the bottom, not \(secondBelow)pt above.")
  }
}

private final class IOSUnreadReopenFixture: HTTPClient, Sendable {
  private let confirmed = Mutex<Set<Int>>([])
  var readReceipts: Set<Int> { confirmed.withLock { $0 } }
  private let tail: Data
  private let empty: Data

  init() throws {
    let entries: [[String: Any]] = (50..<150).map { index in
      let text = (0..<(index.isMultiple(of: 5) ? 6 : 2)).map { "Message \(index), line \($0)." }.joined(separator: "\n")
      return ["id": index, "model": [["role": index.isMultiple(of: 2) ? "assistant" : "user", "content": text,
                                      "timestamp": 1_700_000_000_000 + index]]]
    }
    tail = try JSONSerialization.data(withJSONObject: [
      "data": ["entries": entries, "receipts": [["id": 50, "messageKey": "[50,0]"]],
               "window": ["start": 50, "total": 150, "firstId": 50, "lastId": 149, "hasEarlier": true, "hasLater": false]],
      "meta": ["requestId": "00000000-0000-0000-0000-000000000001", "contractVersion": "1"],
    ])
    empty = try JSONSerialization.data(withJSONObject: [
      "data": ["entries": [] as [[String: Any]], "receipts": [] as [[String: Any]],
               "window": ["start": 150, "total": 150, "firstId": NSNull(), "lastId": NSNull(), "hasEarlier": true, "hasLater": false]],
      "meta": ["requestId": "00000000-0000-0000-0000-000000000002", "contractVersion": "1"],
    ])
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let path = request.url?.path ?? ""
    if request.httpMethod == "POST", path == "/api/v1/attention/receipts" {
      if let data = request.httpBody,
         let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         let ids = body["eventIds"] as? [Int] {
        confirmed.withLock { $0.formUnion(ids) }
      }
      return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"saved":true,"marked":1},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
    }
    let unread = !confirmed.withLock { $0.contains(50) }
    if path == "/api/v1/state" {
      let signal = unread ? "\"reply\"" : "null"
      let body = #"{"data":{"bots":[{"id":"layout-bot","name":"Layout test","roster":{"pinned":false,"pinOrder":null,"revision":0,"signal":\#(signal),"waiting":null,"lastMessageAt":null,"lastMessageId":null}}],"chats":[{"id":"layout","botId":"layout-bot","kind":"desk","archived":false}],"attention":{"count":0}},"meta":{"requestId":"layout"}}"#
      return HTTPResult(status: 200, headers: [:], body: Data(body.utf8))
    }
    if path == "/api/v1/attention" {
      let items: [[String: Any]] = unread ? [["chatId": "layout", "kind": "result", "target": "received-50", "eventId": 50, "at": 1]] : []
      let unreadRows: [[String: Any]] = unread ? [["eventId": 50, "chatId": "layout", "messageKey": "[50,0]", "kind": "reply", "at": 1]] : []
      let chats: [[String: Any]] = unread ? [["chatId": "layout", "botId": "layout-bot", "unread": 1, "replies": 1, "failures": 0, "pending": 0, "actionable": 0]] : []
      let data = try! JSONSerialization.data(withJSONObject: [
        "data": ["context": "ctx", "items": items, "chats": chats, "unread": unreadRows, "received": [] as [[String: Any]]],
        "meta": ["requestId": "att", "contractVersion": "1"],
      ])
      return HTTPResult(status: 200, headers: [:], body: data)
    }
    let query = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
    return HTTPResult(status: 200, headers: [:], body: query.contains { $0.name == "after" } ? empty : tail)
  }
}

private nonisolated final class LayoutHeartbeat: Sendable {
  private struct State { var last = ProcessInfo.processInfo.systemUptime; var maximum = 0.0 }
  private let state = Mutex(State())
  var maximumGap: Double { state.withLock { $0.maximum } }
  func beat() {
    state.withLock { state in
      let now = ProcessInfo.processInfo.systemUptime
      state.maximum = max(state.maximum, now - state.last)
      state.last = now
    }
  }
}

private final class IOSPagingFixture: HTTPClient, Sendable {
  private let appended = Mutex(false)
  private let beforeCount = Mutex(0)
  var beforeReads: Int { beforeCount.withLock { $0 } }
  private let tail: Data
  private let before: Data
  private let reply: Data
  private let empty: Data
  private let settled: Data

  init(emptyTail: Bool = false) throws {
    func page(_ range: Range<Int>, start: Int, total: Int, earlier: Bool) throws -> Data {
      let entries: [[String: Any]] = range.map { index in
        let text = (0..<(index.isMultiple(of: 7) ? 12 : 1)).map { "Message \(index), line \($0)." }.joined(separator: "\n")
        return ["id": index, "model": [["role": index.isMultiple(of: 2) ? "user" : "assistant", "content": text,
                                        "timestamp": 1_700_000_000_000]]]
      }
      return try JSONSerialization.data(withJSONObject: [
        "data": ["entries": entries, "window": ["start": start, "total": total,
                                               "firstId": entries.first?["id"] ?? NSNull(), "lastId": entries.last?["id"] ?? NSNull(),
                                               "hasEarlier": earlier, "hasLater": false]],
        "meta": ["requestId": "00000000-0000-0000-0000-000000000001", "contractVersion": "1"],
      ])
    }
    let fullTail = try page(50..<150, start: 50, total: 150, earlier: true)
    if emptyTail {
      var envelope = try #require(JSONSerialization.jsonObject(with: fullTail) as? [String: Any])
      var data = try #require(envelope["data"] as? [String: Any])
      data["entries"] = [] as [String]
      envelope["data"] = data
      tail = try JSONSerialization.data(withJSONObject: envelope)
    } else { tail = fullTail }
    before = try page(0..<50, start: 0, total: 150, earlier: false)
    reply = try page(150..<151, start: 150, total: 151, earlier: false)
    empty = try page(150..<150, start: 150, total: 150, earlier: false)
    settled = try page(151..<151, start: 151, total: 151, earlier: false)
  }

  func appendReply() { appended.withLock { $0 = true } }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/state" {
      return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"layout-bot","name":"Layout test"}],"chats":[{"id":"layout","botId":"layout-bot","archived":false}]},"meta":{"requestId":"layout"}}"#.utf8))
    }
    let items = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let data: Data
    if items.contains(where: { $0.name == "before" }) {
      beforeCount.withLock { $0 += 1 }
      data = before
    }
    else if let after = items.first(where: { $0.name == "after" }) {
      data = appended.withLock { $0 } ? (after.value == "150" ? settled : reply) : empty
    } else { data = tail }
    return HTTPResult(status: 200, headers: [:], body: data)
  }
}

private final class IOSLayoutFixture: HTTPClient, Sendable {
  private let appended = Mutex(false)
  private let initial: Data
  private let reply: Data
  private let empty: Data
  let messageCount: Int

  init(tallRole: String, longReply: Bool = false) throws {
    let longText = (1...80).map { "Line \($0): This preserved message is taller than the viewport." }.joined(separator: "\n")
    let entries: [[String: Any]] = (1...17).map { index in
      ["id": index, "model": [["role": index == 13 ? tallRole : (index.isMultiple(of: 2) ? "assistant" : "user"),
                               "content": index == 13 ? longText : "Message \(index).", "timestamp": 1_700_000_000_000]]]
    }
    let recorded = tallRole == "recorded" ? ProcessInfo.processInfo.environment["BOTROOM_LAYOUT_TRANSCRIPT"] : nil
    func page(_ entries: [[String: Any]], start: Int, total: Int) throws -> Data {
      try JSONSerialization.data(withJSONObject: [
        "data": ["entries": entries, "window": ["start": start, "total": total,
                                               "firstId": entries.first?["id"] ?? NSNull(), "lastId": entries.last?["id"] ?? NSNull(),
                                               "hasEarlier": false, "hasLater": false]],
        "meta": ["requestId": "00000000-0000-0000-0000-000000000001", "contractVersion": "1"],
      ])
    }
    initial = try recorded.map { try Data(contentsOf: URL(filePath: $0)) } ?? page(entries, start: 0, total: 17)
    let decoded = try #require(TranscriptPage.decode(initial))
    messageCount = decoded.messages.count
    let total = decoded.window.total
    let replyId = (decoded.window.lastId.flatMap(Int.init) ?? 17) + 1
    let replyText = (longReply ? Array(repeating: "This reply extends past the viewport.", count: 60).joined(separator: "\n") + "\n" : "") + "Existing reply received."
    let replyEntry: [String: Any] = ["id": replyId, "model": [["role": "assistant", "content": replyText, "timestamp": 1_700_000_001_000]]]
    reply = try page([replyEntry], start: total, total: total + 1)
    empty = try page([], start: total, total: total)
  }

  func appendReply() { appended.withLock { $0 = true } }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/state" {
      let state = Data(#"{"data":{"bots":[{"id":"layout-bot","name":"Layout test"}],"chats":[{"id":"layout","botId":"layout-bot","archived":false}]},"meta":{"requestId":"layout"}}"#.utf8)
      return HTTPResult(status: 200, headers: [:], body: state)
    }
    if request.httpMethod == "POST", request.url?.path.hasSuffix("/messages") == true {
      let sent = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      let operation = sent?["operationId"] as? String ?? ""
      let receipt = #"{"data":{"operationId":"\#(operation)","operation":"chat.submit","chatId":"layout","admission":"accepted","execution":"running","native":{"kind":"run","runId":"a2513737-ff9c-42fc-878f-e120eb31ae94","submissionId":1}},"meta":{"requestId":"2b6a8c8c-3725-4a97-a915-b93a070f21bf","contractVersion":"1"}}"#
      return HTTPResult(status: 202, headers: [:], body: Data(receipt.utf8))
    }
    let items = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let hasReply = appended.withLock { $0 }
    let after = items.contains { $0.name == "after" }
    return HTTPResult(status: 200, headers: [:], body: after ? (hasReply ? reply : empty) : initial)
  }
}
#endif

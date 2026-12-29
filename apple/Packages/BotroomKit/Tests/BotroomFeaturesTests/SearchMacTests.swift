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

@MainActor @Suite(.serialized) struct SearchMacTests {
  @Test func theSelectionWrapsAndStartsAtTheNearestEnd() {
    let ids = ["a", "b", "c"]
    #expect(PaletteMove.next(from: "a", in: ids, by: 1) == "b")
    #expect(PaletteMove.next(from: "c", in: ids, by: 1) == "a")
    #expect(PaletteMove.next(from: "a", in: ids, by: -1) == "c")
    #expect(PaletteMove.next(from: "gone", in: ids, by: 1) == "a")
    #expect(PaletteMove.next(from: nil, in: [], by: 1) == nil)
  }

  @Test func aSearchResultAboveTheWindowLandsInView() async throws {
    let fixture = try await ArrivalWindow()
    defer { fixture.close() }
    fixture.conversation.expect(.journal("reply-60"))
    fixture.mount()
    try await fixture.settle()
    let frame = try fixture.visible("60/0")
    #expect(frame.offset >= -1 && frame.offset < 120, "The result must start near the top of the transcript: \(frame.offset)")
    #expect(fixture.conversation.window?.messages.last?.entryId == "300")
    #expect(fixture.conversation.window?.hasLater == false)
    #expect(fixture.probe.jumpVisible?() == true)
    fixture.close()
    try await Task.sleep(for: .milliseconds(500))
    #expect(fixture.conversation.readingAnchor == "60/0", "Coming back keeps the result.")
  }

  @Test func aResultInTheOpenConversationLandsInView() async throws {
    let fixture = try await ArrivalWindow()
    defer { fixture.close() }
    fixture.mount()
    try await fixture.settle()
    fixture.conversation.expect(.journal("reply-60"))
    try await fixture.settle()
    let frame = try fixture.visible("60/0")
    #expect(frame.offset >= -1 && frame.offset < 120, "\(frame.offset)")
  }

  @Test func aFarResultInTheLoadedWindowLandsInView() async throws {
    let fixture = try await ArrivalWindow()
    defer { fixture.close() }
    fixture.mount()
    try await fixture.settle()
    fixture.conversation.expect(.journal("reply-256"))
    try await fixture.settle()
    let frame = try fixture.visible("256/0")
    #expect(fixture.conversation.window?.hasLater == false)
    #expect(fixture.probe.jumpVisible?() == true)
    #expect(frame.offset >= -1 && frame.offset < 120, "\(frame.offset)")
  }

  @Test func anEntryThatIsGoneOpensAtTheNewestEnd() async throws {
    let fixture = try await ArrivalWindow()
    defer { fixture.close() }
    fixture.conversation.expect(.journal("reply-999"))
    fixture.mount()
    try await fixture.settle()
    _ = try fixture.visible("300/0")
    #expect(fixture.probe.jumpVisible?() == false)
  }

  @Test func aWaitingCardAboveTheWindowLandsInView() async throws {
    let fixture = try await ArrivalWindow()
    defer { fixture.close() }
    fixture.room.arrive(botId: "pa", at: .card("policy-p1"))
    fixture.mount()
    try await fixture.settle()
    let frame = try fixture.visible("card-policy-p1")
    #expect(frame.offset >= -1 && frame.offset < 120, "\(frame.offset)")
    #expect((fixture.conversation.window?.messages.first?.entryId).flatMap(Int.init) ?? 999 <= 150)
  }

  @Test func dismissingSearchRestoresTheInsertionPointInAMultilineDraft() throws {
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 400),
                                 styleMask: [.titled], backing: .buffered, defer: false)
    let draft = NSTextView(frame: NSRect(x: 0, y: 0, width: 400, height: 100))
    let search = NSTextField(frame: NSRect(x: 0, y: 150, width: 300, height: 44))
    window.contentView?.addSubview(draft)
    window.contentView?.addSubview(search)
    window.orderFront(nil)
    defer { window.orderOut(nil) }
    draft.string = "First line\nReview this"
    let selection = NSRange(location: 11, length: 6)
    try #require(window.makeFirstResponder(draft))
    draft.setSelectedRange(selection)
    let destination = SearchReturnFocus(responder: window.firstResponder)
    try #require(window.makeFirstResponder(search))
    draft.setSelectedRange(.init(location: 0, length: 0))
    destination.restore()
    #expect(window.firstResponder === draft)
    #expect(draft.selectedRange() == selection)
  }

  @Test func escapeClosesThePaletteAndLeavesTheConversationOpen() async throws {
    setenv("BOTROOM_FIXTURE_OPEN", "bot:pa", 1)
    setenv("BOTROOM_FIXTURE_SEARCH", "reply", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN"); unsetenv("BOTROOM_FIXTURE_SEARCH") }
    let fixture = try await HomeWindow(origin: nil, scheme: .light)
    defer { fixture.close() }
    try await fixture.settle(seconds: 2)
    let field = try #require(fixture.field)
    #expect(field.currentEditor() != nil, "The palette must take the keyboard.")
    #expect(field.stringValue == "reply")
    field.currentEditor()?.doCommand(by: #selector(NSResponder.cancelOperation(_:)))
    try await fixture.settle(seconds: 1)
    #expect(fixture.field == nil)
    #expect(fixture.rooms.room?.search.query.isEmpty == true)
    #expect(fixture.rooms.room?.conversation(forBot: "pa")?.window != nil)
  }

  @Test func returnOpensTheSelectedResultAndArrowsMoveIt() async throws {
    setenv("BOTROOM_FIXTURE_SEARCH", "reply", 1)
    defer { unsetenv("BOTROOM_FIXTURE_SEARCH") }
    let fixture = try await HomeWindow(origin: nil, scheme: .light)
    defer { fixture.close() }
    try await fixture.settle(seconds: 2)
    let field = try #require(fixture.field)
    #expect(fixture.rooms.room?.search.results.map(\.citation) == ["journal:60", "journal:80"])
    field.currentEditor()?.doCommand(by: #selector(NSResponder.moveDown(_:)))
    try await fixture.settle(seconds: 1)
    field.currentEditor()?.doCommand(by: #selector(NSResponder.insertNewline(_:)))
    try await fixture.settle(seconds: 2)
    #expect(fixture.field == nil)
    #expect(fixture.rooms.room?.conversation(forBot: "pa")?.revealedMessage == "80/0")
  }

  @Test func theSidePanelOpensAndClosesWhileBotsChange() async throws {
    setenv("BOTROOM_FIXTURE_OPEN", "bot:pa", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN") }
    let fixture = try await HomeWindow(origin: nil, scheme: .light)
    defer { fixture.close() }
    try await fixture.settle(seconds: 1)
    for step in 0..<24 {
      fixture.preferences.store.set(step % 2 == 0, forKey: BotPanel.openKey)
      try await Task.sleep(for: .milliseconds(step % 3 == 0 ? 5 : 120))
      fixture.press(step % 4 < 2 ? "2" : "1")
      fixture.window.setContentSize(NSSize(width: step % 5 == 0 ? 900 : 1280, height: step % 2 == 0 ? 600 : 820))
      fixture.host.layoutSubtreeIfNeeded()
      try await Task.sleep(for: .milliseconds(40))
    }
    try await fixture.settle(seconds: 1)
    #expect(fixture.rooms.room?.conversation(forBot: "pa")?.window != nil)
    #expect(fixture.rooms.room?.conversation(forBot: "kai")?.window != nil)
  }

  @Test func aShortRestoredWindowWithTheUnifiedToolbarKeepsTheConversationVisible() async throws {
    setenv("BOTROOM_FIXTURE_OPEN", "bot:pa", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN") }
    let size = NSSize(width: 1220, height: 700)
    let fixture = try await HomeWindow(origin: nil, scheme: .light, withToolbar: true, size: size)
    defer { fixture.close() }
    try await fixture.settle(seconds: 2)
    #expect(fixture.window.frame.size == size)
    #expect(fixture.rooms.room?.conversation(forBot: "pa")?.window != nil)
    #expect(fixture.probe.jumpVisible?() == false)
  }

  @Test func aWindowNarrowerThanTheMinimumIsHeldAtTheMinimumWithThePanelOpen() async throws {
    setenv("BOTROOM_FIXTURE_OPEN", "bot:pa", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN") }
    let fixture = try await HomeWindow(origin: nil, scheme: .light)
    defer { fixture.close() }
    fixture.preferences.store.set(true, forKey: BotPanel.openKey)
    fixture.window.setFrame(NSRect(x: 0, y: 0, width: 760, height: 480), display: true)
    try await fixture.settle(seconds: 2)
    let content = fixture.window.contentRect(forFrameRect: fixture.window.frame).size
    #expect(content.width >= MacWindowMinimum.panelOpenWidth && content.height >= MacWindowMinimum.height, "\(content)")
    #expect(fixture.rooms.room?.conversation(forBot: "pa")?.window != nil)
  }

  @Test func aNarrowerWindowKeepsTheNewestMessageInView() async throws {
    setenv("BOTROOM_FIXTURE_OPEN", "bot:pa", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN") }
    let fixture = try await HomeWindow(origin: nil, scheme: .light)
    defer { fixture.close() }
    fixture.preferences.store.set(true, forKey: BotPanel.openKey)
    try await fixture.settle(seconds: 3)
    let narrow = MacWindowMinimum.panelOpenWidth
    for (width, height) in [(1280.0, 820.0), (narrow, 600), (1280, 820), (narrow, 820), (narrow, 600), (narrow, 820)] {
      fixture.window.setContentSize(NSSize(width: width, height: height))
      try await fixture.settle(seconds: 2)
      let viewport = try #require(fixture.probe.viewportFrame)
      let row = fixture.probe.rowFrames["300/0"]
      #expect(row?.intersects(viewport) == true, "\(width) × \(height) \(String(describing: row)) \(viewport)")
      #expect(fixture.probe.jumpVisible?() == false, "\(width) × \(height)")
    }
  }

  @Test func conversationHeaderStaysCenteredOverTheChatWithPanelOpenAndClosed() async throws {
    setenv("BOTROOM_FIXTURE_OPEN", "bot:pa", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN") }
    for panelOpen in [true, false] {
      let fixture = try await HomeWindow(origin: nil, scheme: .dark, withToolbar: true)
      defer { fixture.close() }
      fixture.preferences.store.set(panelOpen, forKey: BotPanel.openKey)
      try await fixture.settle(seconds: 2)
      let root = try #require(fixture.window.contentView?.superview)
      let chatMid = try #require(fixture.visibleChatMidX(in: root, panelOpen: panelOpen))
      let pillRect = try #require(fixture.principalPillRect(in: root))
      let delta = abs(pillRect.midX - chatMid)
      print("HEADER_ALIGN panelOpen=\(panelOpen) chatMid=\(chatMid) pill=\(pillRect) delta=\(delta)")
      #expect(delta <= 12, "panelOpen=\(panelOpen) pillMid=\(pillRect.midX) chatMid=\(chatMid)")
      if let dir = ProcessInfo.processInfo.environment["HEADER_ALIGNMENT_SNAPSHOTS"] {
        let output = URL(filePath: dir).appending(path: "mac-header-panel-\(panelOpen ? "open" : "closed").png")
        try FileManager.default.createDirectory(at: output.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fixture.writeFrame(output)
      }
    }
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["SEARCH_RENDER_OUTPUT"] != nil))
  func writesThePaletteOverTheRealMacWindow() async throws {
    let env = ProcessInfo.processInfo.environment
    let output = URL(filePath: try #require(env["SEARCH_RENDER_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    setenv("BOTROOM_FIXTURE_OPEN", "bot:pa", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN"); unsetenv("BOTROOM_FIXTURE_SEARCH") }
    for scheme in [ColorScheme.light, .dark] {
      for (name, words) in [("palette-empty", ""), ("palette-results", "berlin cv"), ("palette-none", "zebra")] {
        setenv("BOTROOM_FIXTURE_SEARCH", words, 1)
        let fixture = try await HomeWindow(origin: env["SEARCH_RENDER_ORIGIN"] ?? "http://127.0.0.1:35911", scheme: scheme)
        try await fixture.settle(seconds: 4)
        try fixture.write(output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png"))
        fixture.close()
      }
      unsetenv("BOTROOM_FIXTURE_SEARCH")
      for (name, anchor) in [("landing", ConversationAnchor.journal("reply-42")), ("card", .card("policy-p-old"))] {
        let fixture = try await HomeWindow(origin: env["SEARCH_RENDER_ORIGIN"] ?? "http://127.0.0.1:35911", scheme: scheme)
        try await fixture.settle(seconds: 2)
        fixture.rooms.room?.arrive(botId: "pa", at: anchor)
        for _ in 0..<60 where fixture.rooms.room?.conversation(forBot: "pa")?.pulsedRow == nil { try await Task.sleep(for: .milliseconds(50)) }
        for step in 1...4 {
          try await Task.sleep(for: .milliseconds(step == 1 ? 260 : 120))
          try fixture.write(output.appending(path: "mac-\(name)-pulse\(step)-\(scheme == .dark ? "dark" : "light").png"))
        }
        try await fixture.settle(seconds: 3)
        try fixture.write(output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png"))
        fixture.close()
      }
    }
  }
}

private actor SearchQuietStream: LiveStream {
  func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) {}
  func stop() {}
}

@MainActor private final class HomeWindow {
  let preferences = TestPreferences()
  let probe = TranscriptScrollProbe()
  let rooms: RoomHub
  let window: NSWindow
  let host: NSView
  private let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)

  private struct Profiles: ProfileStore {
    let profile: ConnectionProfile
    func load() -> StoredProfiles { StoredProfiles(active: profile, lastAddress: profile.address, allowServices: true) }
    func save(_ profiles: StoredProfiles) throws {}
  }

  private struct Vault: SessionVault {
    func read(origin: String, accountId: String) throws -> String? { "fixture" }
    func write(_ token: String, origin: String, accountId: String) throws {}
    func delete(origin: String, accountId: String) throws {}
  }

  init(origin: String?, scheme: ColorScheme, withToolbar: Bool = false, size: NSSize = NSSize(width: 1280, height: 820)) async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let directory = directory
    let address = try BotroomAddress.parse(origin ?? "search.example.com", allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: UUID().uuidString, name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let http: any HTTPClient = origin == nil ? SearchFixtureHTTP() : URLSessionHTTPClient()
    let account = AccountStore(auth: AuthClient(http: http), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202612011200",
                               allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, client: RosterClient(http: http), cache: cache, transcripts: TranscriptClient(http: http),
                openStream: { _, _ in SearchQuietStream() }, commands: CommandClient(http: http), storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    let rootView = AnyView(HomeView(store: account, profile: profile, rooms: rooms)
      .environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
      .environment(\.transcriptScrollProbe, probe).defaultAppStorage(preferences.store)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(origin: NSPoint(x: -20000, y: 0), size: size)
    window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    if withToolbar {
      window.toolbarStyle = .unified
      let controller = NSHostingController(rootView: rootView)
      window.contentViewController = controller
      host = controller.view
    } else {
      let view = NSHostingView(rootView: rootView)
      window.contentView = view
      host = view
    }
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.titlebarAppearsTransparent = true
    window.setFrame(frame, display: true)
    window.makeKeyAndOrderFront(nil)
  }

  func visibleChatMidX(in root: NSView, panelOpen: Bool) -> CGFloat? {
    let dividers = Self.descendants(root)
      .filter { String(describing: type(of: $0)) == "NSSplitDividerView" }
      .map { $0.convert($0.bounds, to: nil).midX }
      .sorted()
    guard let left = dividers.first(where: { $0 > 150 && $0 < 450 }) else { return nil }
    let right = panelOpen
      ? (dividers.last(where: { $0 > left + 200 }) ?? window.frame.width)
      : window.frame.width
    return (left + right) / 2
  }

  func principalPillRect(in root: NSView) -> NSRect? {
    let platters = Self.descendants(root)
      .filter { String(describing: type(of: $0)) == "NSToolbarPlatterView" }
      .map { $0.convert($0.bounds, to: nil) }
      .sorted { $0.minX < $1.minX }
    return platters.first { $0.minX > 300 && $0.maxX < window.frame.width - 150 }
  }

  func writeFrame(_ output: URL) throws {
    let target = window.contentView?.superview ?? host
    let rep = try #require(target.bitmapImageRepForCachingDisplay(in: target.bounds))
    target.cacheDisplay(in: target.bounds, to: rep)
    let image = try #require(rep.cgImage)
    let destination = try #require(CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
  }

  var field: PaletteField.Field? { Self.descendants(host).compactMap { $0 as? PaletteField.Field }.first }

  func settle(seconds: Int) async throws {
    for _ in 0..<(seconds * 10) { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
  }

  func press(_ key: String) {
    guard let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: ProcessInfo.processInfo.systemUptime,
                                       windowNumber: window.windowNumber, context: nil, characters: key, charactersIgnoringModifiers: key,
                                       isARepeat: false, keyCode: key == "1" ? 18 : 19) else { return }
    _ = window.performKeyEquivalent(with: event)
  }

  func write(_ file: URL) throws {
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    let image = try #require(rep.cgImage)
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
  }

  func close() {
    rooms.room?.endSession()
    preferences.remove()
    window.orderOut(nil)
    window.contentView = nil
    try? FileManager.default.removeItem(at: directory)
  }

  private static func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
}

@MainActor private final class ArrivalWindow {
  private let preferences = TestPreferences()
  let room: RoomStore
  let conversation: ConversationStore
  let probe = TranscriptScrollProbe()
  private let host = NSHostingView(rootView: AnyView(EmptyView()))
  private let window: NSWindow
  private let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)

  init() async throws {
    Typography.registerFonts()
    let http = SearchFixtureHTTP()
    room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("search.example.com"), account: Account(id: "a", name: "A", email: "a@example.com")),
                     cookie: "fixture", client: RosterClient(http: http), cache: RosterCache(base: directory), transcripts: TranscriptClient(http: http),
                     openStream: { _, _ in SearchQuietStream() }, commands: CommandClient(http: http), storageBase: directory, onSignedOut: {})
    await room.read()
    conversation = try #require(room.conversation(forBot: "pa"))
    window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 650), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.contentView = host
    window.orderFront(nil)
  }

  func mount() {
    guard let bot = room.bots.first else { return }
    host.rootView = AnyView(ConversationView(bot: bot, room: room).environment(\.appReduceMotion, true).environment(\.transcriptScrollProbe, probe).defaultAppStorage(preferences.store))
  }

  func settle() async throws {
    for _ in 0..<50 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
  }

  func visible(_ id: String) throws -> (offset: CGFloat, height: CGFloat) {
    let viewport = try #require(probe.viewportFrame)
    let row = try #require(probe.rowFrames[id], "The row must be laid out.")
    #expect(row.intersects(viewport))
    return (row.minY - viewport.minY, row.height)
  }

  func close() {
    host.rootView = AnyView(EmptyView())
    preferences.remove()
    window.orderOut(nil)
    window.contentView = nil
    room.endSession()
    try? FileManager.default.removeItem(at: directory)
  }
}

private struct SearchFixtureHTTP: HTTPClient {
  static let total = 300
  static let base = 1_790_000_000_000.0
  static func time(_ id: Int) -> Double { base + Double(id) * 600_000 }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let parts = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!
    switch parts.path {
    case "/api/v1/state":
      return Self.ok(#"{"bots":[{"id":"pa","name":"PA"},{"id":"kai","name":"Kai"}],"chats":[{"id":"c1","botId":"pa","archived":false},{"id":"c2","botId":"kai","archived":false}]}"#)
    case "/api/v1/capabilities":
      return Self.ok(#"{"contractVersion":"1","operations":["state.read"],"limits":{"messageCharacters":32000,"attachmentCount":4}}"#)
    case "/api/v1/workspace":
      let card = #"{"id":"p1","chatId":"c1","created":\#(Self.time(150) + 1),"deadline":4000000000000,"fingerprint":"f","revision":1,"status":"pending","payload":{"kind":"tool","tool":"gmail_send","intent":"Send it","args":{"from":"a@example.com","to":["b@example.com"],"subject":"S","body":"B"},"review":{"write":true,"reason":"sends an email"},"labels":{"confidentiality":"private","sources":[]}}}"#
      return Self.ok(#"{"policyCards":[\#(card)],"approvals":[],"workers":[],"groups":[],"bots":[],"chats":[],"viewer":{"owner":true}}"#)
    case "/api/v1/search":
      let rows = [60, 80].map { #"{"kind":"message","botId":"pa","botName":"PA","chatId":"c1","date":"2026-11-24T10:00:00.000Z","snippet":"Reply \#($0).","citation":"journal:\#($0)","anchor":"entry-reply-\#($0)"}"# }
      return Self.ok(#"{"query":"reply","results":[\#(rows.joined(separator: ","))]}"#)
    case "/api/v1/search/events": return Self.ok(#"{"recorded":true}"#)
    case let path where path.hasSuffix("/transcript"): return transcript(parts)
    default: return HTTPResult(status: 404, headers: [:], body: Data(#"{"error":{"code":"not_found","message":"x"}}"#.utf8))
    }
  }

  private func transcript(_ parts: URLComponents) -> HTTPResult {
    let cursor = parts.queryItems?.first { ["before", "after", "entry", "journal"].contains($0.name) }
    let id = Int(cursor?.value?.split(separator: "-").last ?? "") ?? 0
    let range: ClosedRange<Int>
    switch cursor?.name {
    case "before": range = max(1, id - 50)...(id - 1)
    case "after": range = min(id + 1, Self.total)...min(Self.total, id + 50)
    case nil: range = (Self.total - 49)...Self.total
    case "journal" where id > Self.total: return HTTPResult(status: 404, headers: [:], body: Data(#"{"error":{"code":"not_found","message":"x"}}"#.utf8))
    default: range = max(1, id - 12)...min(Self.total, id + 37)
    }
    let empty = cursor?.name == "after" && id >= Self.total
    let entries = (empty ? [] : Array(range)).map { id in
      let words = "Reply \(id). " + String(repeating: "A passage that wraps over several lines in the window. ", count: id % 5 + 1)
      return #"{"id":\#(id),"kind":"pi.assistant","journalEntryId":"reply-\#(id)","model":[{"role":"assistant","content":"\#(words)","timestamp":\#(Self.time(id))}]}"#
    }
    let first = empty ? "null" : String(range.lowerBound), last = empty ? "null" : String(range.upperBound)
    return Self.ok(#"{"entries":[\#(entries.joined(separator: ","))],"window":{"start":\#(empty ? Self.total : range.lowerBound - 1),"total":\#(Self.total),"firstId":\#(first),"lastId":\#(last),"hasEarlier":\#(!empty && range.lowerBound > 1),"hasLater":\#(!empty && range.upperBound < Self.total)},"receipts":[],"docs":{}}"#)
  }

  private static func ok(_ data: String) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":\#(data),"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
  }
}
#endif

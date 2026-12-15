#if DEBUG
import BotroomCore
import SwiftUI

struct ConversationScrollFixture: View {
  private static var interactionOrigin: String? { argument("--conversation-interactions-origin") }
  private static func argument(_ name: String) -> String? {
    let arguments = ProcessInfo.processInfo.arguments
    guard let index = arguments.firstIndex(of: name), arguments.indices.contains(index + 1) else { return nil }
    return arguments[index + 1]
  }
  static var unread: Bool { ProcessInfo.processInfo.arguments.contains("--conversation-unread-fixture") }
  static var stability: Bool { ProcessInfo.processInfo.arguments.contains("--conversation-scroll-stability") }
  static var fixedRows: Bool { stability && (ProcessInfo.processInfo.arguments.contains("--scroll-stability-fixed-rows")) }
  static var measuring: Bool { ProcessInfo.processInfo.arguments.contains("--conversation-scroll-benchmark") }
  static var requested: Bool { unread || interactionOrigin != nil || measuring || Self.stability || ProcessInfo.processInfo.arguments.contains("--conversation-design-fixture") || ProcessInfo.processInfo.arguments.contains("--conversation-timezone-fixture") || ProcessInfo.processInfo.arguments.contains("--conversation-offline-fixture") }
  private let design = unread || interactionOrigin != nil || ProcessInfo.processInfo.arguments.contains("--conversation-design-fixture") || ProcessInfo.processInfo.arguments.contains("--conversation-timezone-fixture") || ProcessInfo.processInfo.arguments.contains("--conversation-offline-fixture")
  private let offline = ProcessInfo.processInfo.arguments.contains("--conversation-offline-fixture")
  @State private var room: RoomStore?
  @State private var error: String?
  @State private var path: [String] = []
  #if os(macOS)
  @State private var scrollProbe = TranscriptScrollProbe()
  #endif

  var body: some View {
    NavigationStack(path: $path) {
      if design {
        List {
          if let bot = selectedBot { NavigationLink(bot.name, value: bot.id) }
          else if let error { Text(error) }
        }
        .navigationTitle("Botroom")
        .navigationDestination(for: String.self) { _ in conversation }
      } else { conversation }
    }
    .environment(\.messageRenderer, ProcessInfo.processInfo.arguments.contains("--scroll-benchmark-inline") ? .attributedString : .textual)
    #if os(macOS)
    .environment(\.openURL, OpenURLAction { url in
      guard let path = Self.argument("--conversation-content-open-log") else { return .systemAction(url) }
      try? Data(url.absoluteString.utf8).write(to: URL(filePath: path), options: .atomic)
      return .handled
    })
    #endif
    .task {
      do {
        let address = try BotroomAddress.parse(Self.interactionOrigin ?? "scroll-fixture.example.com", allowLoopbackHTTP: Self.interactionOrigin != nil)
        if Self.interactionOrigin != nil, !["127.0.0.1", "localhost"].contains(address.origin.host ?? "") {
          error = "The interaction fixture requires a loopback server."
          return
        }
        let http: any HTTPClient
        if Self.unread {
          http = UnreadConversationHTTP(log: Self.argument("--conversation-unread-log").map { URL(filePath: $0) },
                                        releaseFile: Self.argument("--conversation-unread-hold").map { URL(filePath: $0) })
        } else if Self.interactionOrigin != nil { http = URLSessionHTTPClient() }
        else {
          http = ScrollFixtureHTTP(paged: Self.stability || ProcessInfo.processInfo.arguments.contains("--scroll-benchmark-paged"), design: design, offline: offline, stability: Self.stability)
        }
        let directory = FileManager.default.temporaryDirectory.appending(path: Self.unread ? "conversation-unread-fixture" : (Self.interactionOrigin != nil ? "conversation-interactions" : "conversation-scroll-fixture"))
        let profile = ConnectionProfile(address: address, account: Account(id: "scroll", name: "Scroll fixture", email: "scroll@example.com"))
        let cache = RosterCache(base: directory)
        if Self.measuring || Self.stability { cache.wipeTranscripts(partition: profile.partition) }
        #if os(macOS)
        scrollProbe.fixedRowHeight = Self.fixedRows ? 80 : nil
        #endif
        let next = RoomStore(profile: profile,
                             cookie: "offline", client: RosterClient(http: http), cache: cache,
                             transcripts: TranscriptClient(http: http), commands: CommandClient(http: http),
                             storageBase: directory, onSignedOut: {})
        if Self.interactionOrigin != nil { await next.start() } else { await next.read() }
        if Self.stability, ProcessInfo.processInfo.arguments.contains("--scroll-stability-near-earlier"),
           let bot = next.bots.first, let conversation = next.conversation(forBot: bot.id) {
          await conversation.open()
          #if os(macOS)
          conversation.readingAnchor = conversation.window?.messages.dropFirst(16).first?.id
          #else
          conversation.readingAnchor = conversation.window?.messages.dropFirst(3).first?.id
          #endif
        }
        room = next
        if design, let bot = selectedBot { path = [bot.id] }
      } catch { self.error = "Could not open the scroll fixture: \(error)" }
    }
    .onDisappear { Task { await room?.stop() } }
  }

  private var selectedBot: RosterBot? {
    if let id = Self.argument("--conversation-interactions-bot") { return room?.bots.first { $0.id == id } }
    return room?.bots.first
  }

  @ViewBuilder private var conversation: some View {
    if let room, let bot = selectedBot {
      #if os(macOS)
      if Self.stability, let conversation = room.conversation(forBot: bot.id) {
        ConversationView(bot: bot, room: room)
          .environment(\.transcriptScrollProbe, scrollProbe)
          .background { MacTranscriptScrollCapture(probe: scrollProbe, conversation: conversation).allowsHitTesting(false) }
      } else {
        ConversationView(bot: bot, room: room)
          .background { if Self.unread { NativeDesignWindow().frame(width: 0, height: 0) } }
      }
      #else
      ConversationView(bot: bot, room: room)
      #endif
    }
    else if let error { Text(error) }
    else { Color.clear }
  }
}

private nonisolated struct ScrollFixtureHTTP: HTTPClient {
  let paged: Bool
  let design: Bool
  let offline: Bool
  let stability: Bool
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    guard request.httpMethod == nil || request.httpMethod == "GET" else {
      return HTTPResult(status: 503, headers: [:], body: Data(#"{"error":{"code":"fixture_read_only","message":"This is an offline, read-only fixture."}}"#.utf8))
    }
    if offline { throw .offline }
    if request.url?.path == "/api/v1/state" {
      let settings = ProcessInfo.processInfo.arguments.contains("--conversation-timezone-fixture")
        ? #","settings":{"timezone":"Pacific/Kiritimati"}"# : ""
      return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"scroll-fixture","name":"ButlerBot","face":{"v":1,"body":"blob","color":"teal","eyes":"pill","eyeScale":1}}],"chats":[{"id":"scroll","botId":"scroll-fixture","archived":false}]\#(settings)},"meta":{"requestId":"scroll-fixture"}}"#.utf8))
    }
    guard let url = request.url else { throw .offline }
    let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let limit = query.first { $0.name == "limit" }.flatMap { Int($0.value ?? "") } ?? 100
    let total = design ? Self.designWords.count : (paged ? 500 : 1)
    let start: Int
    let end: Int
    if let before = query.first(where: { $0.name == "before" }).flatMap({ Int($0.value ?? "") }) {
      end = max(0, min(total, before)); start = max(0, end - limit)
    } else if let after = query.first(where: { $0.name == "after" }).flatMap({ Int($0.value ?? "") }) {
      start = min(total, max(0, after + 1)); end = min(total, start + limit)
    } else { end = total; start = max(0, end - limit) }
    let entries: [[String: Any]] = (start..<end).map { index in
      let contentIndex = design || paged ? index : 497
      return ["id": index, "model": [["role": contentIndex.isMultiple(of: 2) ? "user" : "assistant",
                                      "content": design ? Self.designWords[index] : (stability ? Self.stabilityWords(index) : Self.words(contentIndex)),
                                      "timestamp": 1_794_650_400_000 + index * 60_000]]]
    }
    let envelope: [String: Any] = ["data": ["entries": entries, "window": ["start": start, "total": total,
                                "firstId": entries.first?["id"] ?? NSNull(), "lastId": entries.last?["id"] ?? NSNull(),
                                "hasEarlier": start > 0, "hasLater": end < total]], "meta": ["requestId": "scroll-fixture", "contractVersion": "1"]]
    do { return HTTPResult(status: 200, headers: [:], body: try JSONSerialization.data(withJSONObject: envelope)) }
    catch { throw .offline }
  }

  private static func words(_ index: Int) -> String {
    if index.isMultiple(of: 2) {
      return "Can you compare the options for the weekend and give me a short recommendation? Keep the travel time and the total cost in mind."
    }
    if index.isMultiple(of: 7) {
      return (1...35).map { "### Option \($0)\n\nThis gives you a quieter morning and time for a walk. **Travel is straightforward**, with one change. The price includes breakfast.\n\n| Detail | Result |\n| --- | --- |\n| Travel | 45 minutes |\n| Budget | Within the limit |\n\n- Book an early train.\n- Leave room for a relaxed lunch.\n" }.joined(separator: "\n")
    }
    return "I would choose the quieter option. It fits the budget and leaves more time together.\n\nThe train takes about 45 minutes, and breakfast is included. You can leave after the morning rush and still have most of the day there."
  }

  private static func stabilityWords(_ index: Int) -> String {
    if index.isMultiple(of: 2) {
      return (1...(index % 9 + 1)).map { "Question \(index), line \($0): compare the options and keep the travel time in mind." }.joined(separator: "\n")
    }
    let paragraph = "The quieter option fits the budget and leaves more time together. The train takes about 45 minutes, and breakfast is included."
    if index.isMultiple(of: 13) {
      return "## Options \(index)\n\n\(paragraph)\n\n| Choice | Travel | Cost |\n| --- | ---: | ---: |\n| Train | 45 minutes | £20 |\n| Bus | 60 minutes | £15 |\n\n> Keep the afternoon free.\n>\n> - A short walk\n> - Lunch together\n\nAfter the comparison."
    }
    if index.isMultiple(of: 17) {
      return "## Plan \(index)\n\n\(paragraph)\n\n```swift\nlet options = [\"train\", \"bus\"]\nfor option in options {\n  print(option)\n}\n```\n\nLeave time for a walk."
    }
    return "## Recommendation \(index)\n\n" + Array(repeating: paragraph, count: index % 6 + 1).joined(separator: "\n\n")
      + "\n\n- Leave after the morning rush.\n- Keep the afternoon free."
  }

  private static let designWords = [
    "Find somewhere quiet for the weekend. Nothing that needs a long drive.",
    "I found three places within an hour by train. The riverside cottage looks like the best fit: a small garden, breakfast included, and a walk from the station.",
    "How does it compare with the other two?",
    "**The cottage is my pick.** The hotel has better food nearby, but its rooms face a busy road.",
    "That sounds good. Check whether Saturday is available.",
    "Saturday is available. I saved the details so you can look when you have a moment."
  ]
}
#endif

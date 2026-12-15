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

@MainActor @Suite(.serialized) struct NerdViewPlacementTests {
  @Test(arguments: [false])
  func changingViewKeepsTheSameMessageAndPointOffset(accessibility: Bool) async throws {
    Typography.registerFonts()
    let store = ConversationStore(chatId: "nerd", address: try BotroomAddress.parse("nerd.example.com"), cookie: "synthetic",
                                  client: TranscriptClient(http: NerdLayoutHTTP()), minimumGap: .zero)
    await store.open()
    let anchor = try #require(store.window?.messages.filter { $0.speaker == .bot }.dropFirst(4).first)
    store.readingAnchor = anchor.id
    store.readingAnchorOffset = -137
    let probe = TranscriptScrollProbe()
    let content = AnyView(TranscriptList(conversation: store, bot: RosterBot(id: "nerd", name: "ButlerBot"), live: false)
      .dynamicTypeSize(accessibility ? .accessibility3 : .large)
      .environment(\.appReduceMotion, true)
      .environment(\.transcriptScrollProbe, probe))
    #if os(macOS)
    let host = NSHostingView(rootView: content)
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 600), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
    window.contentView = host
    window.orderFront(nil)
    defer { host.rootView = AnyView(EmptyView()); window.orderOut(nil); store.close() }
    func settle() async throws {
      for _ in 0..<16 { try await Task.sleep(for: .milliseconds(50)); host.layoutSubtreeIfNeeded() }
    }
    func offset() throws -> Double {
      let viewport = try #require(probe.viewportFrame)
      let row = try #require(probe.rowFrames[anchor.id])
      #expect(row.intersects(viewport))
      return row.minY - viewport.minY
    }
    #else
    let host = UIHostingController(rootView: content)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; store.close() }
    func settle() async throws {
      for _ in 0..<16 { try await Task.sleep(for: .milliseconds(50)); host.view.layoutIfNeeded() }
    }
    func children(_ view: UIView) -> [UIView] { view.subviews.flatMap { [$0] + children($0) } }
    func offset() throws -> Double {
      let collection = try #require(children(host.view).compactMap { $0 as? UICollectionView }.first)
      let source = try #require(collection.dataSource as? UICollectionViewDiffableDataSource<Int, String>)
      let path = try #require(source.indexPath(for: "row:" + anchor.id))
      let frame = try #require(collection.layoutAttributesForItem(at: path)?.frame)
      return frame.minY - collection.contentOffset.y - collection.adjustedContentInset.top
    }
    #endif
    try await settle()
    let before = try offset()
    #expect(abs(before) > 5, "The control must stop partway through a message.")
    for mode in [TranscriptView.nerd, .standard, .nerd] {
      await store.setView(mode)
      try await settle()
      let after = try offset()
      print("NERD-PLACEMENT ax3=\(accessibility) view=\(mode) before=\(before) after=\(after)")
      #expect(abs(after - before) < 1, "Summary rows must preserve the message's signed point offset.")
      let rows = TranscriptRow.rows(store.window?.messages ?? [], calendar: .current, workFacts: store.window?.workFacts ?? [])
      #expect(rows.contains { if case .work = $0 { return true }; return false } == (mode == .nerd))
    }
  }
}

private struct NerdLayoutHTTP: HTTPClient {
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let query = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
    func value(_ name: String) -> String? { query.first { $0.name == name }?.value }
    let total = 160
    let limit = min(200, max(1, value("limit").flatMap(Int.init) ?? 100))
    let start: Int
    if let entry = value("entry").flatMap(Int.init) { start = max(0, entry - limit / 4) }
    else if let after = value("after").flatMap(Int.init) { start = after + 1 }
    else if let before = value("before").flatMap(Int.init) { start = max(0, before - limit) }
    else { start = total - limit }
    let end = min(total, start + limit)
    var entries: [String] = []
    for id in start..<end {
      let run = id / 4
      let entry: String
      switch id % 4 {
      case 0:
        entry = #"{"id":\#(id),"kind":"botroom.input","data":{"runId":"run-\#(run)"},"model":[{"role":"user","content":"Please read the next page and keep the result brief.","timestamp":\#(run * 20000 + 1000)}]}"#
      case 1:
        entry = #"{"id":\#(id),"kind":"pi.assistant","model":[{"role":"assistant","content":[{"type":"toolCall","id":"call-\#(run)","name":"web_read"}]}]}"#
      case 2:
        entry = #"{"id":\#(id),"model":[{"role":"toolResult","toolCallId":"call-\#(run)","content":"Synthetic result"}]}"#
      default:
        let text = String(repeating: "This is a synthetic reading check. The useful result stays easy to read while its work details stay secondary. ", count: 5)
        entry = #"{"id":\#(id),"journalEntryId":"reply-run-\#(run)","model":[{"role":"assistant","content":"\#(text)","timestamp":\#(run * 20000 + 17000)}]}"#
      }
      if value("view") == "all" || id % 4 == 0 || id % 4 == 3 { entries.append(entry) }
    }
    let first = start < end ? String(start) : "null"
    let last = start < end ? String(end - 1) : "null"
    let body = #"{"data":{"entries":[\#(entries.joined(separator: ","))],"window":{"start":\#(start),"total":\#(total),"firstId":\#(first),"lastId":\#(last),"hasEarlier":\#(start > 0),"hasLater":\#(end < total)}},"meta":{"requestId":"nerd","contractVersion":"1"}}"#
    return HTTPResult(status: 200, headers: [:], body: Data(body.utf8))
  }
}

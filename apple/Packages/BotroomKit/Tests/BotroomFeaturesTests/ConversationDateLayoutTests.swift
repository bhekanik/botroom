#if os(iOS)
import Foundation
import SwiftUI
import Testing
import UIKit
@testable import BotroomCore
@testable import BotroomFeatures

@MainActor @Suite(.serialized)
struct ConversationDateLayoutTests {
  @Test func changingTheZoneReconfiguresRetainedDateRows() async throws {
    let conversation = ConversationStore(chatId: "dates", address: try BotroomAddress.parse("dates.example.com"),
                                         cookie: "fixture", client: TranscriptClient(http: DateTranscriptHTTP()))
    await conversation.open()
    let bot = RosterBot(id: "dates", name: "Dates")
    let messages = try #require(conversation.window?.messages)
    var calendar = Calendar(identifier: .gregorian)
    calendar.locale = Locale(identifier: "en_GB")
    calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
    let rows = TranscriptRow.rows(messages, calendar: calendar)
    let probe = DateRenderProbe()
    func content(_ calendar: Calendar) -> some View {
      IOSConversationTranscript(conversation: conversation, bot: bot, live: false, composer: nil, working: false,
                                rows: rows, calendar: calendar, rowContent: { row in
                                  if case .day(let date, _) = row {
                                    probe.captions.append(DayCaption.text(date, calendar: calendar))
                                  }
                                  return AnyView(TranscriptRowView(row: row, bot: bot, calendar: calendar))
                                }, outgoingContent: { _ in AnyView(EmptyView()) }, statusContent: { AnyView(EmptyView()) })
    }
    let host = UIHostingController(rootView: content(calendar))
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil; conversation.close() }
    try await Task.sleep(for: .milliseconds(600))
    let collection = try #require(descendants(host.view).compactMap { $0 as? UICollectionView }.first)
    let source = try #require(collection.dataSource as? UICollectionViewDiffableDataSource<Int, String>)
    let ids = source.snapshot().itemIdentifiers
    let first = try #require(probe.captions.last)
    #expect(first.hasSuffix("15:30"))
    probe.captions.removeAll()
    calendar.timeZone = try #require(TimeZone(identifier: "Pacific/Honolulu"))
    host.rootView = content(calendar)
    try await Task.sleep(for: .milliseconds(600))
    #expect(source.snapshot().itemIdentifiers == ids, "The same retained rows must receive the new calendar.")
    #expect(probe.captions.last?.hasSuffix("13:30") == true)

    window.frame.size.height += collection.contentSize.height + collection.adjustedContentInset.bottom
      + collection.adjustedContentInset.top - collection.bounds.height - 40
    host.view.setNeedsLayout()
    host.view.layoutIfNeeded()
    try await Task.sleep(for: .milliseconds(300))
    let overflow = collection.contentSize.height + collection.adjustedContentInset.bottom
      + collection.adjustedContentInset.top - collection.bounds.height
    #expect(overflow > 0 && overflow < 80)
    collection.delegate?.scrollViewWillBeginDragging?(collection)
    collection.setContentOffset(CGPoint(x: 0, y: -collection.adjustedContentInset.top), animated: false)
    collection.delegate?.scrollViewDidEndDragging?(collection, willDecelerate: false)
    collection.setNeedsLayout()
    collection.layoutIfNeeded()
    try await Task.sleep(for: .milliseconds(200))
    #expect(abs(collection.contentOffset.y + collection.adjustedContentInset.top) < 1,
            "A layout pass must not undo a reader's scroll when the row geometry stays the same.")
  }

  private func descendants(_ view: UIView) -> [UIView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }
}

@MainActor private final class DateRenderProbe { var captions: [String] = [] }

private struct DateTranscriptHTTP: HTTPClient {
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"entries":[{"id":1,"model":[{"role":"user","content":"A dated message.","timestamp":1735687800000}]}],"window":{"start":0,"total":1,"firstId":1,"lastId":1,"hasEarlier":false,"hasLater":false}},"meta":{"requestId":"dates","contractVersion":"1"}}"#.utf8))
  }
}
#endif

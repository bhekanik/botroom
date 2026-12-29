#if os(iOS)
import BotroomCore
import SwiftUI
import Testing
import UIKit
@testable import BotroomFeatures

@MainActor @Suite(.serialized)
struct MessageSwipeTests {
  @Test func aReplySwipeKeepsItsMessageIdentityAcrossAReorderedSnapshot() async throws {
    let first = message("one")
    let second = message("two")
    var replied: [String] = []
    var owner = transcript([first, second]) { replied.append($0.id) }
    let collection = UICollectionView(frame: CGRect(x: 0, y: 0, width: 402, height: 700),
      collectionViewLayout: UICollectionViewCompositionalLayout.list(using: .init(appearance: .plain)))
    let coordinator = owner.makeCoordinator()
    coordinator.attach(collection)
    coordinator.update(owner)
    let configuration = try #require(coordinator.replyActions(at: IndexPath(item: 0, section: 0)))
    let action = try #require(configuration.actions.first)
    #expect(configuration.performsFirstActionWithFullSwipe)
    owner = transcript([second, first]) { replied.append($0.id) }
    coordinator.update(owner)
    var completed = false
    action.handler(action, collection) { completed = $0 }
    #expect(completed)
    #expect(replied == [first.id])
    coordinator.invalidate()
    action.handler(action, collection) { completed = $0 }
    #expect(!completed)
    #expect(replied.count == 1)
  }

  @Test func nonmessageRowsAndALockedComposerExposeNoReplySwipe() throws {
    let message = message("one")
    let owner = transcript([.status, message], reply: nil)
    let collection = UICollectionView(frame: .zero, collectionViewLayout: UICollectionViewFlowLayout())
    let coordinator = owner.makeCoordinator()
    coordinator.attach(collection)
    defer { coordinator.invalidate() }
    coordinator.update(owner)
    #expect(coordinator.replyActions(at: IndexPath(item: 0, section: 0)) == nil)
    #expect(coordinator.replyActions(at: IndexPath(item: 1, section: 0)) == nil)
    #expect(!TranscriptCollectionItem.status.canReply)
    #expect(!TranscriptCollectionItem.live("Still arriving").canReply)
    #expect(message.canReply)
  }

  @Test func onlyNewRepliesAtTheEndEnterTheTranscript() {
    let first = message("first")
    let reply = message("reply")
    func arrivals(_ before: [TranscriptCollectionItem], _ after: [TranscriptCollectionItem]) -> Set<String> {
      transcript(after, reply: nil).arrivals(after: transcript(before, reply: nil), existing: Set(before.map(\.id)))
    }
    #expect(arrivals([.status], [first, reply, .status]).isEmpty)
    #expect(arrivals([first], [first, reply]) == [reply.id])
    #expect(arrivals([first, reply], [message("earlier"), first, reply]).isEmpty)
    #expect(arrivals([first], [first, .live("One")]) == ["live"])
    #expect(arrivals([first, .live("One")], [first, .live("One more")]).isEmpty)
    #expect(arrivals([first, .live("One more")], [first, reply]).isEmpty)
    #expect(arrivals([first], [first, .row(.message(.init(id: "sent", entryId: "sent", speaker: .person, text: "Saved")))]).isEmpty)
  }

  private func message(_ id: String) -> TranscriptCollectionItem {
    .row(.message(TranscriptMessage(id: id, entryId: id, speaker: .bot, text: "A complete answer.", reference: .init(entryId: id, messageIndex: 0))))
  }

  private func transcript(_ items: [TranscriptCollectionItem], reply: ((TranscriptCollectionItem) -> Void)?) -> TranscriptCollection {
    TranscriptCollection(items: items, bot: .init(id: "b", name: "ButlerBot"), live: true, working: false,
      controls: .init(hasComposer: true, stopping: false, awaitingReply: false, hasDraft: false, stopDisabled: true, retry: [:]),
      scheme: .light, typeSize: .large, calendar: .current, reduced: false, facesPaused: true, arrivalEpoch: 0,
      scenePhase: .active, jumpRequest: 0, replyAction: reply, initialAnchor: nil, initialOffset: 0,
      content: { _ in AnyView(Text("A complete answer.")) }, changed: { _ in }, anchorChanged: { _, _ in })
  }
}
#endif

import SwiftUI
import Testing
@testable import BotroomFeatures
@testable import BotroomCore

@MainActor @Suite struct ReplyVisibilityTests {
  @Test func jumpAfterAnOldUnreadSourceReadsTheActualTail() async throws {
    let http = UnreadConversationHTTP(log: nil)
    let conversation = ConversationStore(chatId: "scroll", address: try BotroomAddress.parse("unread.example.com"), cookie: "fixture",
                                         client: TranscriptClient(http: http), minimumGap: .zero)
    await conversation.open()
    #expect(conversation.window?.messages.last?.entryId == "499")
    await conversation.revealUnread(MessageReference(entryId: "1", messageIndex: 0))
    #expect(conversation.revealedMessage == "1/0")
    #expect(conversation.window?.hasLater == true)
    await conversation.loadLatest()
    #expect(conversation.window?.messages.last?.entryId == "499")
    #expect(conversation.window?.hasLater == false)
    #expect(conversation.window?.firstId == "400")
    conversation.close()
  }

  @Test func reopeningAtLatestAfterDetachedUnreadLandingLoadsTheTail() async throws {
    let http = UnreadConversationHTTP(log: nil)
    let conversation = ConversationStore(chatId: "scroll", address: try BotroomAddress.parse("unread.example.com"), cookie: "fixture",
                                         client: TranscriptClient(http: http), minimumGap: .zero)
    await conversation.open()
    await conversation.revealUnread(MessageReference(entryId: "1", messageIndex: 0))
    #expect(conversation.window?.hasLater == true)
    conversation.close()
    #expect(conversation.readingAnchor == nil)
    await conversation.open()
    #expect(conversation.window?.messages.last?.entryId == "499")
    #expect(conversation.window?.hasLater == false)
    conversation.close()
  }

  @Test func openingMeasuresUnreadBeforeSendingReceipts() async throws {
    let viewport = ConversationReceiptViewport()
    viewport.settleDelay = .seconds(60)
    viewport.allowed = { true }
    viewport.needsPreview = { true }
    viewport.measureNow = { ["401/0"] }
    var preview: Set<String> = []
    var emitted: Set<String> = []
    viewport.preview = { preview = $0 }
    viewport.visible = { emitted = $0 }
    viewport.schedule()
    for _ in 0..<100 where preview.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
    #expect(preview == ["401/0"])
    #expect(emitted.isEmpty)
    viewport.flush()
    #expect(emitted == preview)
    viewport.stop()
  }

  @Test func continuousScrollingAccumulatesPassedRepliesInsteadOfStarvingDebounce() async throws {
    let viewport = ConversationReceiptViewport()
    viewport.settleDelay = .milliseconds(80)
    viewport.flushDelay = .milliseconds(40)
    viewport.sampleInterval = .zero
    var currentVisible: Set<String> = []
    var emitted: Set<String> = []
    viewport.allowed = { true }
    viewport.measureNow = { currentVisible }
    viewport.visible = { emitted.formUnion($0) }
    for id in ["401/0", "403/0", "405/0", "407/0", "409/0"] {
      currentVisible = [id]
      viewport.sample()
      viewport.schedule()
      try await Task.sleep(for: .milliseconds(15))
    }
    viewport.flush()
    #expect(emitted == ["401/0", "403/0", "405/0", "407/0", "409/0"])
    viewport.stop()
  }

  @Test func coveredOrDisallowedScrollNeverAccumulatesOrEmitsReceipts() {
    let viewport = ConversationReceiptViewport()
    viewport.sampleInterval = .zero
    var allowed = false
    var emitted: [Set<String>] = []
    viewport.allowed = { allowed }
    viewport.measureNow = { ["401/0"] }
    viewport.visible = { emitted.append($0) }
    viewport.sample(force: true)
    viewport.flush()
    #expect(emitted.isEmpty)
    allowed = true
    viewport.cover(true, messageID: "401/0")
    viewport.sample(force: true)
    viewport.flush()
    #expect(emitted.isEmpty)
    viewport.cover(false, messageID: "401/0")
    viewport.flush()
    #expect(emitted == [["401/0"]])
    viewport.stop()
  }

  @Test func reassignedProbeUnregistersPreviousMessageID() {
    let viewport = ConversationReceiptViewport()
    let probe = ReceiptView()
    viewport.register(probe, messageID: "401/0")
    #expect(viewport.registeredMessageIDs == ["401/0"])
    viewport.register(probe, messageID: "409/0")
    #expect(viewport.registeredMessageIDs == ["409/0"])
    viewport.unregister(probe)
    #expect(viewport.registeredMessageIDs.isEmpty)
    viewport.stop()
  }

  @Test func aRemovedDuplicateProbeLeavesTheOneOnScreenRegistered() {
    let viewport = ConversationReceiptViewport()
    let shown = ReceiptView()
    let recycled = ReceiptView()
    viewport.register(shown, messageID: "50/0")
    viewport.register(recycled, messageID: "50/0")
    viewport.unregister(recycled)
    #expect(viewport.registeredMessageIDs == ["50/0"])
    viewport.unregister(shown)
    #expect(viewport.registeredMessageIDs.isEmpty)
    viewport.stop()
  }

  @Test func dismantledProbeCannotReregisterOrOverwriteReplacementProbe() {
    let viewport = ConversationReceiptViewport()
    let oldProbe = ConversationReceiptProbe.ProbeView()
    oldProbe.changed = { [weak viewport, weak oldProbe] in
      if let oldProbe { viewport?.register(oldProbe, messageID: "497/0") }
    }
    oldProbe.dismantle = { [weak viewport, weak oldProbe] in
      if let oldProbe { viewport?.unregister(oldProbe) }
    }
    oldProbe.changed?()
    #expect(viewport.registeredMessageIDs == ["497/0"])
    oldProbe.teardown()
    #expect(viewport.registeredMessageIDs.isEmpty)
    let newProbe = ConversationReceiptProbe.ProbeView()
    viewport.register(newProbe, messageID: "497/0")
    oldProbe.changed?()
    #expect(viewport.registeredMessageIDs == ["497/0"])
    viewport.unregister(newProbe)
    #expect(viewport.registeredMessageIDs.isEmpty)
    viewport.stop()
  }
}

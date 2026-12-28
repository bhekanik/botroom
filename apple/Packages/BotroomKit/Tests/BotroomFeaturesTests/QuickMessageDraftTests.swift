#if os(macOS)
import BotroomDesign
import Testing
import BotroomFeatures

@MainActor @Suite
struct QuickMessageDraftTests {
  private func begin(_ draft: inout QuickMessageDraft, name: String) throws -> QuickMessageDraft.Send {
    let send = draft.begin(name: name)
    return try #require(send)
  }

  @Test func aLateReceiptLeavesTheNextDraftAndItsDestinationAlone() throws {
    var draft = QuickMessageDraft(bot: "notes", text: "Remember this")
    let request = try begin(&draft, name: "Notes")
    #expect(draft.sending)
    #expect(draft.begin(name: "Notes") == nil)
    draft.text = "Review this instead"
    draft.bot = "review"
    #expect(draft.finish(request, accepted: true) == .send)
    #expect(draft.finish(request, accepted: true) == nil)
    #expect(draft.text == "Review this instead")
    #expect(draft.bot == "review")
    #expect(draft.sent == nil)
    #expect(draft.canSend)
  }

  @Test func typingAgainEvenTheSameWordsCancelsDismissal() throws {
    var draft = QuickMessageDraft(bot: "notes", text: "First")
    let request = try begin(&draft, name: "Notes")
    draft.text = ""
    draft.text = "First"
    #expect(draft.finish(request, accepted: true) == .send)
    #expect(draft.text == "First")
    #expect(draft.sent == nil)
    let next = try begin(&draft, name: "Notes")
    #expect(draft.finish(next, accepted: true) == .send)
    #expect(draft.text.isEmpty)
    #expect(draft.sent == next.id)
    draft.text = "Second"
    #expect(draft.sent == nil)
    #expect(draft.status == nil)
  }

  @Test func anUnconfirmedSendCanOnlyReuseTheSameRequestForTheSameDestination() throws {
    var draft = QuickMessageDraft(bot: "notes", text: " Review ")
    let first = try begin(&draft, name: "Notes")
    #expect(draft.finish(first, accepted: false) == .error)
    #expect(draft.text == " Review ")
    let retry = try begin(&draft, name: "Notes")
    #expect(retry.id == first.id)
    #expect(draft.finish(retry, accepted: false) == .error)
    draft.bot = "review"
    let other = try begin(&draft, name: "Review")
    #expect(other.id != first.id)
    #expect(draft.finish(other, accepted: nil) == nil)
    #expect(!draft.sending)
    #expect(!draft.canSend)
    #expect(draft.text == " Review ")
  }
}
#endif

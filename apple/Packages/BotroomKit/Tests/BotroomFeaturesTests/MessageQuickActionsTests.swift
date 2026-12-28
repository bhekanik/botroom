import BotroomCore
import BotroomDesign
import Foundation
import Testing
@testable import BotroomFeatures

@MainActor
@Suite struct MessageQuickActionsTests {
  @Test func quotedMarkdownRendersInlineFormattingAndStripsBlockMarkers() {
    let input = """
    ## Summary
    > **Staysure Annual Multi-Trip** and *Allianz* with `Region 4`
    - Automatic renewal
    """
    let rendered = QuotedMarkdown.attributed(input)
    let plain = String(rendered.characters)
    #expect(!plain.contains("**"))
    #expect(!plain.contains("##"))
    #expect(!plain.contains("> "))
    #expect(plain.contains("Summary"))
    #expect(plain.contains("Staysure Annual Multi-Trip"))
    #expect(plain.contains("Allianz"))
    #expect(plain.contains("Region 4"))
    #expect(plain.contains("Automatic renewal"))
    let intents = rendered.runs.compactMap { $0.inlinePresentationIntent }
    #expect(intents.contains(.stronglyEmphasized))
    #expect(intents.contains(.emphasized))
    #expect(intents.contains(.code))
  }

  @Test func reactionsAreDisabledOnOwnMessagesAndEnabledOnOthers() {
    #expect(MessageQuickActions.allowsReaction(for: .person) == false)
    #expect(MessageQuickActions.allowsReaction(for: .bot) == true)
    #expect(MessageQuickActions.allowsReaction(for: .person, override: true) == true)
    #expect(MessageQuickActions.allowsReaction(for: .bot, override: false) == false)
  }

  @Test func copyConfirmsOnlyTheMessageWrittenToTheClipboard() {
    let copies = MessageCopyFeedback()
    let message = TranscriptMessage(id: "first", entryId: "entry", speaker: .bot, text: "Draft")
    let failed = TranscriptMessage(id: "second", entryId: "next", speaker: .bot, text: "", failure: "Try later")
    var cues: [Haptics.Kind] = []
    var written: [String] = []
    let write: @MainActor (String) -> Bool = { value in
      written.append(value)
      return value == "Draft"
    }
    copies.copy(message, write: write) { cues.append($0) }
    #expect(copies.receipt?.copied == true)
    let first = copies.receipt
    copies.copy(message, write: write) { cues.append($0) }
    #expect(copies.receipt?.revision != first?.revision)
    copies.copy(failed, write: write) { cues.append($0) }
    #expect(copies.receipt?.id == failed.id)
    #expect(copies.receipt?.copied == false)
    #expect(cues == [.copy, .copy, .error])
    #expect(written == ["Draft", "Draft", "Try later"])
  }

  @Test func aFailedClipboardWriteCannotConfirmALinkOrTheCardsSource() {
    var cues: [Haptics.Kind] = []
    for (kind, label) in [(MessagePasteboard.Content.link, "Link"), (.html, "HTML")] {
      let denied = MessagePasteboard.copy("Draft", as: kind, write: { _ in false }) { cues.append($0) }
      #expect(!denied.copied)
      #expect(denied.notice.hasPrefix("Couldn’t copy"))
      let saved = MessagePasteboard.copy("Draft", as: kind, write: { $0 == "Draft" }) { cues.append($0) }
      #expect(saved.copied)
      #expect(saved.notice == label + " copied")
    }
    #expect(cues == [.error, .copy, .error, .copy])
  }

  @Test func onlyANewForegroundReceiptConfirmsADecision() {
    #expect(DecisionCardRow.feedback(previous: nil, settled: nil, active: true) == nil)
    #expect(DecisionCardRow.feedback(previous: nil, settled: .allow, active: true) == .approve)
    #expect(DecisionCardRow.feedback(previous: nil, settled: .deny, active: true) == .stop)
    #expect(DecisionCardRow.feedback(previous: nil, settled: .allow, active: false) == nil)
    #expect(DecisionCardRow.feedback(previous: .allow, settled: .allow, active: true) == nil)
    #expect(DecisionCardRow.feedback(previous: .deny, settled: nil, active: true) == nil)
  }

  @Test func sendAndFailureFeedbackStayWithTheVisibleComposer() {
    let first = NSObject(), second = NSObject()
    let ready = ComposerFeedback(owner: ObjectIdentifier(first), sends: 1, notice: nil, retry: nil)
    let posted = ComposerFeedback(owner: ObjectIdentifier(first), sends: 2, notice: nil, retry: nil)
    let switching = ComposerFeedback(owner: ObjectIdentifier(second), sends: 3, notice: .couldntSend, retry: nil)
    let checking = ComposerFeedback(owner: ObjectIdentifier(first), sends: 2, notice: .checking, retry: nil)
    let failed = ComposerFeedback(owner: ObjectIdentifier(first), sends: 2, notice: .couldntSend, retry: nil)
    let retry = ComposerFeedback(owner: ObjectIdentifier(first), sends: 2, notice: nil, retry: .refused("Try later"))
    #expect(posted.cue(after: ready, active: true) == .send)
    #expect(posted.cue(after: ready, active: false) == nil)
    #expect(switching.cue(after: posted, active: true) == nil)
    #expect(ready.cue(after: posted, active: true) == nil)
    #expect(checking.cue(after: posted, active: true) == nil)
    #expect(failed.cue(after: checking, active: true) == .error)
    #expect(failed.cue(after: checking, active: false) == nil)
    #expect(failed.cue(after: failed, active: true) == nil)
    let refusedAgain = ComposerFeedback(owner: ObjectIdentifier(first), sends: 3, notice: .couldntSend, retry: nil)
    #expect(refusedAgain.cue(after: failed, active: true) == .error)
    #expect(retry.cue(after: posted, active: true) == .error)
  }

  @Test func onlyFreshVisibleActivityPlaysOneCue() {
    let active = RosterBot(id: "a", name: "Notes", activity: BotActivity(state: "working"))
    let done = RosterBot(id: "a", name: "Notes", activity: BotActivity(state: "done"))
    let pending = RosterBot(id: "a", name: "Notes", activity: BotActivity(state: "done", needsYouCount: 1))
    let other = RosterBot(id: "b", name: "Lists", activity: BotActivity(state: "done"))
    var feedback = ConversationFeedback()
    #expect(feedback.update(bot: pending, live: true, active: true).cue == nil)
    feedback.reset(bot: active)
    #expect(feedback.update(bot: pending, live: true, active: true).cue == .decisionArrived)
    #expect(feedback.update(bot: pending, live: true, active: true).cue == nil)
    feedback.reset(bot: active)
    #expect(feedback.update(bot: done, live: true, active: true).cue == .arrival)
    feedback.reset(bot: active)
    #expect(feedback.update(bot: other, live: true, active: true).cue == nil)
    feedback.reset(bot: active)
    #expect(feedback.update(bot: pending, live: true, active: false).cue == nil)
    #expect(feedback.update(bot: pending, live: true, active: true).cue == nil)
    feedback.reset(bot: active)
    #expect(feedback.update(bot: done, live: false, active: true).cue == nil)
    #expect(feedback.update(bot: done, live: true, active: true).cue == nil)
  }
}

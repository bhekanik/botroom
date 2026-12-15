import BotroomCore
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
}

#if os(macOS)
import Foundation
import Testing
@testable import BotroomCore
@testable import BotroomFeatures

@MainActor @Suite struct MenuBarLabelTests {
  private func bot(_ id: String, _ signal: RosterSignal?, count: Int = 1) -> RosterBot {
    var made = RosterBot(id: id, name: id)
    made.roster = RosterPlacement(pinned: false, revision: 0, signal: signal,
                                  waiting: signal == nil ? nil : RosterWaiting(label: "Couldn’t finish", count: count, chatId: "c"))
    return made
  }

  @Test func theLabelSaysWhatWaitsAsTheRowDoes() {
    let failed = MenuBarGlance(bots: [bot("Budget", .failure)], attentionCount: 1)
    #expect(MenuBarFaceLabel.label(failed) == "Botroom, Budget couldn’t finish, 1 waiting")
    let asks = MenuBarGlance(bots: [bot("Budget", .failure), bot("PA", .approval, count: 2)], attentionCount: 3)
    #expect(MenuBarFaceLabel.label(asks) == "Botroom, PA needs you, 3 waiting")
    #expect(MenuBarFaceLabel.label(MenuBarGlance(bots: [bot("PA", nil)], attentionCount: 0)) == "Botroom, all calm")
  }
}
#endif

import BotroomCore
import BotroomDesign
import Foundation
import Testing
@testable import BotroomFeatures

@MainActor @Suite struct RosterHoldTests {
  private func bot(_ id: String, pinned: Bool = false) -> RosterBot {
    var bot = RosterBot(id: id, name: id)
    bot.roster = RosterPlacement(pinned: pinned, revision: 0)
    return bot
  }

  @Test func anOpenMenuKeepsRowsAndSectionsWhereTheyWere() {
    let before = [bot("a", pinned: true), bot("b"), bot("c")]
    let hold = RosterHold(before)
    let after = [bot("a", pinned: true), bot("b", pinned: true), bot("c")].reversed().map { $0 }
    let shown = RosterHold.arrange(after, holding: hold)
    #expect(shown.map(\.bot.id) == ["a", "b", "c"])
    #expect(shown.map(\.pinned) == [true, false, false])
    #expect(shown[1].bot.roster?.pinned == true, "The row's own facts still update.")
  }

}

@MainActor @Suite struct RosterLayoutTests {
  @Test func twoPinsFitAtNormalWidthsAndNeedMoreRoomAsTextGrows() {
    let width: CGFloat = HomeView.pinPairWidth(for: HomeView.minimumPortraitWidth)
    #if os(macOS)
    #expect(width == CGFloat(248 - 2 * 16))
    #expect(width <= CGFloat(280 - 2 * 16))
    #expect(HomeView.pinPairWidth(for: 90) > CGFloat(232 - 2 * 16))
    #expect(HomeView.pinPairWidth(for: 130) > CGFloat(280 - 2 * 16))
    #else
    #expect(width == CGFloat(330))
    #endif
    #expect(HomeView.pinPairWidth(for: 180) > width)
  }
}

@MainActor @Suite struct RosterWordsTests {
  private func bot(_ signal: RosterSignal?, _ waiting: RosterWaiting?, state: String = "idle", label: String? = nil) -> RosterBot {
    var bot = RosterBot(id: "pa", name: "PA", activity: BotActivity(state: state, label: label))
    bot.preview = "The last words."
    bot.roster = RosterPlacement(pinned: true, pinOrder: 1, revision: 0, signal: signal, waiting: waiting)
    return bot
  }

  #if os(macOS)
  @Test func portraitsKeepRequestsVisibleAndReadQuietPreviewsAloud() {
    let reply = bot(.reply, nil)
    #expect(RosterRow(bot: reply, faceSize: 36, style: .portrait).visibleLine == nil)
    #expect(RosterRow(bot: reply, faceSize: 36, style: .pinned).visibleLine == reply.preview)
    #expect(RosterRow.spoken(reply, line: RosterRow.line(for: reply), time: "09:41") == "PA, New reply, Pinned, 09:41, The last words.")
    let waiting = bot(.approval, RosterWaiting(label: "Needs you to confirm a schedule", count: 1, chatId: "c"))
    #expect(RosterRow(bot: waiting, faceSize: 36, style: .portrait).visibleLine == "Needs you to confirm a schedule")
    let failed = bot(.failure, RosterWaiting(label: "Couldn’t finish · Sign in again", count: 1, chatId: "c"))
    #expect(RosterRow(bot: failed, faceSize: 36, style: .portrait).visibleLine == failed.roster?.waiting?.label)
    let busy = bot(nil, nil, state: "working", label: "Reading")
    #expect(RosterRow(bot: busy, faceSize: 36, style: .portrait).visibleLine == "Reading")
  }
  #endif

  @Test func aWaitingRowSaysWhatItNeedsOnceInItsName() {
    let waiting = bot(.approval, RosterWaiting(label: "Needs your approval · 2 waiting", count: 2, chatId: "c"), state: "working", label: "Reading")
    #expect(RosterRow.line(for: waiting) == "Needs your approval · 2 waiting")
    let spoken = RosterRow.spoken(waiting, line: RosterRow.line(for: waiting), time: "09:41")
    #expect(spoken == "PA, Pinned, 09:41, Needs your approval · 2 waiting")
    let reply = bot(.reply, nil)
    #expect(RosterRow.spoken(reply, line: RosterRow.line(for: reply), time: nil) == "PA, New reply, Pinned, The last words.")
    let busy = bot(nil, nil, state: "working", label: "Reading")
    #expect(RosterRow.line(for: busy) == "Reading")
  }

  @Test func theNumberStaysInOnePieceWhenTheWordsTakeTwoLines() {
    #expect(WaitingWords.shown("Needs your approval · 2 waiting") == "Needs your approval ·\u{a0}2\u{a0}waiting")
    #expect(WaitingWords.shown("Sam · hello") == "Sam · hello")
  }

  @Test func aGroupRowSaysWhatItNeedsOnceAndThenItsLastWords() throws {
    func group(_ roster: String, unread: Int = 0) throws -> GroupSummary {
      try JSONDecoder().decode(GroupSummary.self, from: Data(#"{"id":"g","name":"Home","archived":false,"persistent":true,"revision":1,"people":[],"bots":[],"preview":"Sam: hello","unread":\#(unread),"created":1,"lastActivity":1,"roster":\#(roster)}"#.utf8))
    }
    let asked = try group(#"{"signal":"input","waiting":{"label":"Chef asks you","count":1,"chatId":"t","card":"t:4:0"}}"#)
    #expect(asked.roster?.waiting?.card == "t:4:0" && asked.roster?.signal == .input)
    #expect(GroupRosterRow.spoken(asked, title: "Home", line: "Chef asks you") == "Home, Kept, Chef asks you")
    let unread = try group(#"{"signal":"reply","waiting":null}"#, unread: 2)
    #expect(GroupRosterRow.spoken(unread, title: "Home", line: unread.preview) == "Home, Kept, Unread messages, Sam: hello")
    let older = try JSONDecoder().decode(GroupSummary.self, from: try JSONEncoder().encode(asked))
    #expect(older == asked, "The saved list keeps the row.")
  }
}

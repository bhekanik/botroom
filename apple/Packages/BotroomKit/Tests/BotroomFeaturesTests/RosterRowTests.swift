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

  @Test func everyBotLayoutKeepsTheLatestMessage() {
    let waiting = bot(.approval, RosterWaiting(label: "Needs your approval", count: 1, chatId: "c"))
    let failed = bot(.failure, RosterWaiting(label: "Couldn’t finish", count: 1, chatId: "other"))
    let busy = bot(nil, nil, state: "working", label: "Reading")
    for style in [RosterRow.Style.recent, .pinned, .portrait] {
      for value in [bot(.reply, nil), waiting, failed, busy] {
        #expect(RosterRow(bot: value, faceSize: 36, style: style).visibleLine == "The last words.")
      }
      var empty = waiting
      empty.preview = nil
      #expect(RosterRow(bot: empty, faceSize: 36, style: style).visibleLine == "Nothing yet")
    }
  }

  @Test func voiceOverReadsTheMessageAndTheAlertOnce() {
    let waiting = bot(.approval, RosterWaiting(label: "Needs your approval · 2 waiting", count: 2, chatId: "c"))
    #expect(RosterRow.spoken(waiting, time: "09:41") == "PA, Pinned, 09:41, The last words., Needs your approval · 2 waiting")
    #expect(RosterRow.spoken(bot(.reply, nil), time: nil, onCall: true) == "PA, New reply, Pinned, On a call, The last words.")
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

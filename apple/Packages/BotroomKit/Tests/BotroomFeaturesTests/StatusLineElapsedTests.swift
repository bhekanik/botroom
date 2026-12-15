import Foundation
import Testing
@testable import BotroomFeatures

@Suite struct StatusLineElapsedTests {
  private let start = Date(timeIntervalSince1970: 1_000_000)

  @Test func aRunShowsHowLongItHasTaken() {
    #expect(StatusLine.elapsed(state: "working", since: start, now: start.addingTimeInterval(125), reduceMotion: false) == "2m 5s")
    #expect(StatusLine.elapsed(state: "thinking", since: start, now: start.addingTimeInterval(9), reduceMotion: false) == nil)
  }

  @Test func aWaitShowsNoTimerAsOnTheWeb() {
    for state in ["needs-you", "waiting", "failed", "done", "offline"] {
      #expect(StatusLine.elapsed(state: state, since: start, now: start.addingTimeInterval(29_631), reduceMotion: false) == nil, "\(state)")
    }
  }
}

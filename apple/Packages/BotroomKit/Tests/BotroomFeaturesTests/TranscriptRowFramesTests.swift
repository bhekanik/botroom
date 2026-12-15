#if os(macOS)
import Foundation
import Testing
@testable import BotroomFeatures

@MainActor @Suite struct TranscriptRowFramesTests {
  private let first = CGRect(x: 0, y: 10, width: 5, height: 5)
  private let second = CGRect(x: 0, y: 20, width: 5, height: 5)

  @Test func aLeavingCopyThatReportedLastDoesNotTakeTheLiveRowsPlace() {
    var rows = TranscriptRowFrames()
    let leaving = UUID(), live = UUID()
    rows.report("60/0", frame: first, owner: leaving)
    rows.report("60/0", frame: second, owner: live)
    rows.report("60/0", frame: first, owner: leaving)
    #expect(rows["60/0"] == second)
    rows.forget("60/0", owner: leaving)
    #expect(rows["60/0"] == second)
    rows.forget("60/0", owner: live)
    #expect(rows["60/0"] == nil)
  }

  @Test func blankViewportDetectionFlagsMissingVisibleRowsWhenContentExists() {
    let placement = MacTranscriptPosition()
    #expect(!placement.isBlankViewport(hasContent: true))
    placement.viewport = CGRect(x: 0, y: 0, width: 760, height: 600)
    #expect(!placement.isBlankViewport(hasContent: false))
    #expect(placement.isBlankViewport(hasContent: true))

    let owner = UUID()
    placement.report("1/0", frame: CGRect(x: 0, y: -400, width: 700, height: 100), owner: owner)
    #expect(placement.isBlankViewport(hasContent: true))

    placement.report("2/0", frame: CGRect(x: 0, y: 200, width: 700, height: 120), owner: owner)
    #expect(!placement.isBlankViewport(hasContent: true))

    placement.forget("2/0", owner: owner)
    #expect(placement.isBlankViewport(hasContent: true))
  }
}
#endif

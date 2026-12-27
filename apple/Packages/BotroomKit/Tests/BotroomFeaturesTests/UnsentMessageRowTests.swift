import CoreGraphics
import Testing
@testable import BotroomFeatures

@MainActor struct UnsentMessageRowTests {
  @Test func aLongDragOrAQuickFlickToTheLeftDismisses() {
    #expect(UnsentMessageRow.dismisses(CGSize(width: -120, height: 10), predicted: CGSize(width: -120, height: 10)))
    #expect(UnsentMessageRow.dismisses(CGSize(width: -40, height: 4), predicted: CGSize(width: -220, height: 12)))
  }

  @Test func aShortDragAScrollOrADragToTheRightKeepsTheMessage() {
    #expect(!UnsentMessageRow.dismisses(CGSize(width: -40, height: 4), predicted: CGSize(width: -60, height: 6)))
    #expect(!UnsentMessageRow.dismisses(CGSize(width: -100, height: 140), predicted: CGSize(width: -300, height: 400)))
    #expect(!UnsentMessageRow.dismisses(CGSize(width: 120, height: 0), predicted: CGSize(width: 240, height: 0)))
  }
}

import Foundation
import Testing
@testable import BotroomFaces

@Suite struct FaceScheduleTests {
  @Test func stateChangesGetAFrameWithin250MillisecondsEvenAtLowFrequency() {
    let start = Date(timeIntervalSinceReferenceDate: 10_000)
    let schedule = FaceSchedule(nextDue: { $0 + 10_000 }, floorMs: 0, frozen: false, revision: 0)
    var entries = schedule.entries(from: start, mode: .lowFrequency)
    _ = entries.next()
    let next = entries.next()

    #expect(next != nil)
    if let next { #expect(next.timeIntervalSince(start) <= 0.25) }
  }
}

import Foundation
import Testing
@testable import BotroomFaces

@Suite struct SchedulePredictionTests {
  @Test func frozenDrawingHoldsImmediatelyAndResumesWithoutMountingAnotherEngine() {
    let engine = FaceEngine(spec: FaceSpec(body: .blob, color: .sky), activity: .working, seed: "freeze")
    let before = engine.render(now: 100, size: 44)
    engine.suspend()
    let frozen = engine.render(now: 250, size: 44, paused: true)
    #expect(frozen.body == before.body)
    #expect(frozen.eyes.flatMap(\.ring) == before.eyes.flatMap(\.ring))
    let resumed = engine.render(now: 500, size: 44)
    #expect(resumed.body != frozen.body)
  }

  @Test func enumeratingPastDoneDoesNotExpireTheDisplayedOverlayOrConsumeRandomness() throws {
    for activity in [ActivityState.done, .thinking, .writing, .working, .idle, .needsYou] {
      let spec = FaceSpec(body: .blob, color: .sky)
      let displayed = FaceEngine(spec: spec, activity: activity, seed: "prediction")
      let control = FaceEngine(spec: spec, activity: activity, seed: "prediction")
      let schedule = FaceSchedule(nextDue: { displayed.nextFrame(after: $0, size: 96) }, floorMs: 0, frozen: false, revision: 0)
      var entries = schedule.entries(from: Date(timeIntervalSinceReferenceDate: 0), mode: .normal)
      var dates: [Date] = []
      while let date = entries.next() {
        dates.append(date)
        if date.timeIntervalSinceReferenceDate > 12 { break }
        #expect(dates.count < 2000)
      }
      #expect(displayed.shown == activity)
      #expect(dates.count > 2)
      for date in dates {
        let now = FaceClock.ms(date)
        let actual = displayed.render(now: now, size: 96)
        let expected = control.render(now: now, size: 96)
        #expect(actual.bodyYaw == expected.bodyYaw)
        #expect(actual.eyes.flatMap(\.ring) == expected.eyes.flatMap(\.ring))
        #expect(actual.body == expected.body)
        #expect(displayed.frame.poseIndex == control.frame.poseIndex)
      }
    }
  }

}

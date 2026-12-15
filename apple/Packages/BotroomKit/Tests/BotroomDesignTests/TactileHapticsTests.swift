import Testing
@testable import BotroomDesign

@MainActor
@Suite struct TactileHapticsTests {
  @Test func everyHapticKindHasValidMonotonicBoundedPattern() {
    let all = Haptics.Kind.allCases
    #expect(all.count >= 15)
    for kind in all {
      let pattern = Haptics.pattern(for: kind)
      #expect(!pattern.steps.isEmpty)
      var previousTime = -1.0
      for step in pattern.steps {
        #expect(step.time >= previousTime)
        #expect(step.intensity >= 0.1 && step.intensity <= 1.0)
        #expect(step.sharpness >= 0.1 && step.sharpness <= 1.0)
        #expect(step.duration >= 0)
        previousTime = step.time
      }
    }
  }

  @Test func signatureMobileHapticsAreDistinctMultiBeatTextures() {
    let signatures: [Haptics.Kind] = [.send, .stop, .approve, .arrival, .decisionArrived, .reaction, .copy, .warning, .error]
    var patterns: [HapticPattern] = []
    for kind in signatures {
      let pattern = Haptics.pattern(for: kind)
      #expect(pattern.steps.count >= 2)
      patterns.append(pattern)
    }
    let uniqueCount = Set(patterns.map { $0.steps.map { "\($0.time)|\($0.intensity)|\($0.sharpness)|\($0.duration)" }.joined(separator: ";") }).count
    #expect(uniqueCount == signatures.count)
    let stopHasContinuous = Haptics.pattern(for: .stop).steps.contains { $0.isContinuous }
    #expect(stopHasContinuous)
    #expect(Haptics.pattern(for: .error).steps.count == 3)
  }

  @Test func hapticsPreferenceGatesPlaybackCleanly() {
    var seen: [Haptics.Kind] = []
    var enabled = false
    let previousPerformer = Haptics.performer
    let previousEnabled = Haptics.enabledProvider
    defer {
      Haptics.performer = previousPerformer
      Haptics.enabledProvider = previousEnabled
    }
    Haptics.performer = { seen.append($0) }
    Haptics.enabledProvider = { enabled }

    for kind in Haptics.Kind.allCases {
      Haptics.play(kind)
    }
    #expect(seen.isEmpty)

    enabled = true
    for kind in Haptics.Kind.allCases {
      Haptics.play(kind)
    }
    #expect(seen == Haptics.Kind.allCases)
  }

  @Test func coyoteTouchAndHitstopMetricsMeetMobileBounds() {
    #expect(TactileMetrics.minimumTouchTarget >= 44)
    #expect(TactileMetrics.coyoteSlop >= 12)
    #expect((30...100).contains(TactileMetrics.hitstopSendMs))
    #expect((30...100).contains(TactileMetrics.hitstopStopMs))
    #expect((30...100).contains(TactileMetrics.hitstopApproveMs))
  }
}

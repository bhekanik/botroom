import Foundation
import SwiftUI

public enum FaceClock {
  public static func ms(_ date: Date) -> Double { date.timeIntervalSinceReferenceDate * 1000 }
  public static var now: Double { ms(Date()) }
}

@MainActor @Observable public final class FaceConditions {
  public static let shared = FaceConditions()

  public private(set) var lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
  public private(set) var thermal = ProcessInfo.processInfo.thermalState

  public var floorMs: Double { lowPower || thermal == .serious ? 1000 / 20 : 0 }
  public var frozen: Bool { thermal == .critical }

  private init() {
    let center = NotificationCenter.default
    center.addObserver(forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { FaceConditions.shared.refresh() }
    }
    center.addObserver(forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { FaceConditions.shared.refresh() }
    }
  }

  private func refresh() {
    lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
    thermal = ProcessInfo.processInfo.thermalState
  }
}

struct FaceSchedule: TimelineSchedule {
  let nextDue: (Double) -> Double
  let floorMs: Double
  let frozen: Bool
  let revision: Int

  func entries(from start: Date, mode: TimelineScheduleMode) -> Entries {
    let requestedFloor = mode == .lowFrequency ? 1000.0 : floorMs
    return Entries(nextDue: nextDue, floorMs: min(requestedFloor, Entries.maxWaitMs), last: start, first: true, frozen: frozen)
  }

  struct Entries: Sequence, IteratorProtocol {
    let nextDue: (Double) -> Double
    let floorMs: Double
    var last: Date
    var first: Bool
    let frozen: Bool

    static let maxWaitMs = 250.0

    mutating func next() -> Date? {
      if first {
        first = false
        return last
      }
      if frozen { return nil }
      let now = FaceClock.ms(last)
      var due = Swift.min(nextDue(now), now + Self.maxWaitMs)
      due = Swift.max(due, now + floorMs)
      last = Date(timeIntervalSinceReferenceDate: due / 1000)
      return last
    }
  }
}

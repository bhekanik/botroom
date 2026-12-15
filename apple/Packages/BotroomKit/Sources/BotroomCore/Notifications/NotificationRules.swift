import Foundation

public enum NotificationPermission: Sendable, Equatable { case notDetermined, granted, denied }

public struct PrimingRecord: Codable, Equatable, Sendable {
  public var laters: Int
  public var lastLater: Date?

  public init(laters: Int = 0, lastLater: Date? = nil) {
    self.laters = laters
    self.lastLater = lastLater
  }
}

public enum PrimingPolicy {
  public static let laterGap: TimeInterval = 7 * 24 * 60 * 60

  public static func showsRow(permission: NotificationPermission, record: PrimingRecord, now: Date) -> Bool {
    guard permission == .notDetermined else { return false }
    switch record.laters {
    case 0: return true
    case 1: return now >= (record.lastLater ?? .distantPast).addingTimeInterval(laterGap)
    default: return false
    }
  }

  public static func later(_ record: PrimingRecord, now: Date) -> PrimingRecord {
    PrimingRecord(laters: record.laters + 1, lastLater: now)
  }
}

public enum StreamPresence: String, Sendable, Equatable {
  case nearby, background
}

public struct MacActivity: Equatable, Sendable {
  public var windowKey: Bool
  public var screenLocked: Bool
  public var asleep: Bool
  public var idleSeconds: TimeInterval

  public init(windowKey: Bool, screenLocked: Bool, asleep: Bool, idleSeconds: TimeInterval) {
    self.windowKey = windowKey
    self.screenLocked = screenLocked
    self.asleep = asleep
    self.idleSeconds = idleSeconds
  }

  public static let idleLimit: TimeInterval = 120

  public var presence: StreamPresence? {
    if screenLocked || asleep { return .background }
    if windowKey { return nil }
    return idleSeconds < Self.idleLimit ? .nearby : .background
  }
}

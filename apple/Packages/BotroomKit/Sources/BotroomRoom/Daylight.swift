import Foundation

public enum SkyPhase: String, CaseIterable, Sendable {
  case dawn, day, golden, dusk, night
}

public struct Sky: Equatable, Sendable {
  public enum Disc: String, Sendable { case sun, moon }
  public var phase: SkyPhase
  public var light: Double
  public var disc: Disc
  public var discX: Double
  public var discY: Double
  public var lamps: Bool
}

public enum Daylight {
  static let latitude = 45.0
  static let nightBelow = -6.0
  static let lampsBelow = -2.5
  static let goldenUnder = 8.0
  static let dawnUntil = 4.0
  static let rad = Double.pi / 180

  struct Parts: Equatable { let year, month, day, hour, minute, second: Int }

  public static func usableZone(_ identifier: String?) -> TimeZone {
    identifier.flatMap(TimeZone.init(identifier:)) ?? TimeZone.current
  }

  static func wallClock(_ instant: Double, _ zone: TimeZone) -> Parts {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let date = Date(timeIntervalSince1970: (instant / 1000).rounded(.down))
    let c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
    return Parts(year: c.year!, month: c.month!, day: c.day!, hour: c.hour! % 24, minute: c.minute!, second: c.second!)
  }

  static func utc(_ year: Int, _ month0: Int, _ day: Int, _ hour: Int = 0, _ minute: Int = 0, _ second: Int = 0) -> Double {
    let y = month0 < 2 ? year - 1 : year
    let m = month0 + 1
    let era = (y >= 0 ? y : y - 399) / 400
    let yoe = y - era * 400
    let mp = (m + 9) % 12
    let doy = (153 * mp + 2) / 5 + day - 1
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    let days = era * 146_097 + doe - 719_468
    return Double(days) * 86_400_000 + Double(hour * 3_600_000 + minute * 60_000 + second * 1000)
  }

  static func offsetMinutes(_ instant: Double, _ zone: TimeZone) -> Double {
    let p = wallClock(instant, zone)
    return JS.round((utc(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - (instant / 1000).rounded(.down) * 1000) / 60_000)
  }

  public static func localDay(_ instant: Double, _ zone: TimeZone) -> Int {
    let p = wallClock(instant, zone)
    return Int((utc(p.year, p.month - 1, p.day) / 86_400_000).rounded(.down))
  }

  static func sunAt(_ instant: Double, _ zone: TimeZone) -> (altitude: Double, morning: Bool, solarHour: Double) {
    let p = wallClock(instant, zone)
    let jan = offsetMinutes(utc(p.year, 0, 1, 12), zone)
    let jul = offsetMinutes(utc(p.year, 6, 1, 12), zone)
    let standard = min(jan, jul)
    let summer = offsetMinutes(instant, zone) - standard
    let south = jan > jul
    let hours = Double(p.hour) + Double(p.minute) / 60 + Double(p.second) / 3600 - summer / 60
    let solarHour = (hours.truncatingRemainder(dividingBy: 24) + 24).truncatingRemainder(dividingBy: 24)
    let dayOfYear = ((utc(p.year, p.month - 1, p.day) - utc(p.year, 0, 1)) / 86_400_000).rounded(.down)
    let declination = -23.44 * cos(((2 * Double.pi) / 365) * (dayOfYear + 10)) * rad
    let lat = (south ? -latitude : latitude) * rad
    let hourAngle = (solarHour - 12) * 15 * rad
    let altitude = asin(sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hourAngle)) / rad
    return (altitude, solarHour < 12, solarHour)
  }

  static func smooth(_ lo: Double, _ hi: Double, _ v: Double) -> Double {
    let t = max(0, min(1, (v - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)
  }

  public static func skyAt(_ instant: Double, _ zone: TimeZone) -> Sky {
    let (altitude, morning, solarHour) = sunAt(instant, zone)
    let phase: SkyPhase = altitude < nightBelow ? .night
      : morning ? (altitude < dawnUntil ? .dawn : .day)
      : altitude < 0 ? .dusk : altitude < goldenUnder ? .golden : .day
    let light = JS.round(smooth(nightBelow, 10, altitude) * 100) / 100
    let sunUp = altitude >= nightBelow + 2
    let across = sunUp ? solarHour / 24 : (solarHour + 12).truncatingRemainder(dividingBy: 24) / 24
    let x = 0.14 + 0.72 * max(0, min(1, (across - 0.25) / 0.5))
    let height = sunUp ? max(-0.2, altitude / 60) : min(1, max(0.25, -altitude / 40))
    let y = max(0.16, min(1.05, 0.88 - height * 0.72))
    return Sky(phase: phase, light: light, disc: sunUp ? .sun : .moon, discX: round(x), discY: round(y), lamps: altitude < lampsBelow)
  }

  static func round(_ v: Double) -> Double { JS.round(v * 1000) / 1000 }
}

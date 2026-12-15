import BotroomDesign
import Foundation

enum DayCaption {
  static func text(_ date: Date, now: Date = .now, calendar: Calendar = .current) -> String {
    let locale = calendar.locale ?? .autoupdatingCurrent
    let time = date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale,
                                             calendar: calendar, timeZone: calendar.timeZone))
    if calendar.isDate(date, inSameDayAs: now) { return "\(Copy.today) \(time)" }
    if let yesterday = calendar.date(byAdding: .day, value: -1, to: now),
       calendar.isDate(date, inSameDayAs: yesterday) { return "\(Copy.yesterday) \(time)" }
    let sameYear = calendar.isDate(date, equalTo: now, toGranularity: .year)
    let style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
      .day().month(.abbreviated)
    let day = date.formatted(sameYear ? style : style.year())
    return "\(day) \(time)"
  }
}

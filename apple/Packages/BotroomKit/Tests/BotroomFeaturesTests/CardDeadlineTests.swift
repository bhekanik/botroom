import Foundation
import Testing

@testable import BotroomFeatures

@MainActor @Suite struct CardDeadlineTests {
  @Test func aDeadlineNamesTheDayInTheGivenZone() throws {
    let deadline = try #require(ISO8601DateFormatter().date(from: "2026-12-08T20:00:00Z"))
    let tokyo = try #require(TimeZone(identifier: "Asia/Tokyo"))
    let words = CardDeadline.words(deadline, zone: tokyo, locale: Locale(identifier: "en_US"))
    #expect(words.contains("Dec 9, 2026"))
    #expect(words.contains("5:00"))
  }

  @Test func noDeadlineLastsAsLongAsTheTask() {
    #expect(CardDeadline.words(nil, zone: .gmt) == "the task ends")
  }
}

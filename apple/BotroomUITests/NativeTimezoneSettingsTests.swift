#if os(iOS)
import Foundation
import XCTest

final class NativeTimezoneSettingsTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_TIMEZONE_CHECK"] == "1", let value = env["BOTROOM_NATIVE_TIMEZONE_ORIGIN"] else {
      throw XCTSkip("Requires the disposable answer-cards fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testATimezoneSavesAndSurvivesLeavingSettingsWithTheDraft() async throws {
    for theme in ["light", "dark"] {
      try await Self.scenario(at: origin)
      let app = launch(theme)
      let bot = app.descendants(matching: .any).matching(identifier: "roster.ButlerBot").firstMatch
      XCTAssertTrue(bot.waitForExistence(timeout: 20))
      bot.tap()
      let field = app.descendants(matching: .any).matching(identifier: "composer.field").firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 10))
      field.tap()
      field.typeText("Keep these words.")
      back(app)
      openTimezone(app, showing: "London", theme: theme)
      capture(app, "timezone-list-\(theme)")
      find("johannesburg", in: app)
      capture(app, "timezone-search-\(theme)")
      app.buttons["settings.timezone.Africa/Johannesburg"].tap()
      try await Self.waitForTimezone("Africa/Johannesburg", at: origin)
      let done = app.buttons["Done"].firstMatch
      leaveSearch(app)
      back(app)
      XCTAssertTrue(done.waitForExistence(timeout: 5), app.debugDescription)
      done.tap()
      bot.tap()
      XCTAssertTrue(field.waitForExistence(timeout: 10))
      XCTAssertEqual(field.value as? String, "Keep these words.")
      app.terminate()

      let again = launch(theme)
      openTimezone(again, showing: "Johannesburg", theme: theme)
      again.terminate()
    }
  }

  @MainActor func testALostReplyReadsTheSavedZoneBack() async throws {
    try await Self.scenario(at: origin, loseReply: true)
    let app = launch("light")
    openTimezone(app, showing: "London", theme: "light")
    find("tokyo", in: app)
    app.buttons["settings.timezone.Asia/Tokyo"].tap()
    try await Self.waitForTimezone("Asia/Tokyo", at: origin)
    let row = app.buttons["settings.timezone.Asia/Tokyo"]
    let chosen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isSelected == true AND isEnabled == true"), object: row)
    XCTAssertEqual(XCTWaiter.wait(for: [chosen], timeout: 10), .completed)
    XCTAssertFalse(app.buttons["settings.timezone.retry"].exists)
  }

  @MainActor private func launch(_ theme: String) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                           "-appearance.colorScheme", theme]
    app.launch()
    return app
  }

  @MainActor private func openTimezone(_ app: XCUIApplication, showing place: String, theme: String) {
    let account = app.buttons["home.accountRow"]
    XCTAssertTrue(account.waitForExistence(timeout: 20))
    account.tap()
    let entry = app.descendants(matching: .any).matching(identifier: "settings.timezone").firstMatch
    XCTAssertTrue(entry.waitForExistence(timeout: 10))
    XCTAssertTrue(entry.label.contains(place), entry.label)
    capture(app, "settings-entry-\(place)-\(theme)")
    entry.tap()
    XCTAssertTrue(app.navigationBars["Timezone"].waitForExistence(timeout: 10))
    let current = app.descendants(matching: .any).matching(identifier: "settings.timezone.current").firstMatch
    XCTAssertTrue(current.waitForExistence(timeout: 5) && current.isHittable, app.debugDescription)
    XCTAssertTrue(app.staticTexts["Follows your phone or computer when its timezone changes. Existing schedules keep theirs."].isHittable, app.debugDescription)
    capture(app, "timezone-open-\(place)-\(theme)")
  }

  @MainActor private func back(_ app: XCUIApplication) {
    let button = app.navigationBars.buttons.matching(identifier: "BackButton").firstMatch
    if button.waitForExistence(timeout: 5) { button.tap() } else { app.navigationBars.buttons.firstMatch.tap() }
  }

  @MainActor private func leaveSearch(_ app: XCUIApplication) {
    for label in ["Cancel", "close", "Close"] {
      let button = app.buttons[label].firstMatch
      if button.exists, button.isHittable { button.tap(); return }
    }
  }

  @MainActor private func find(_ words: String, in app: XCUIApplication) {
    let search = app.searchFields.firstMatch
    if !search.waitForExistence(timeout: 3) { app.swipeDown() }
    XCTAssertTrue(search.waitForExistence(timeout: 5), app.debugDescription)
    search.tap()
    search.typeText(words)
  }

  private static func scenario(at origin: String, loseReply: Bool = false) async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__scenario")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["name": "empty", "loseReply": loseReply])
    _ = try await URLSession.shared.data(for: request)
  }

  private static func waitForTimezone(_ expected: String, at origin: String) async throws {
    let url = try XCTUnwrap(URL(string: origin + "/api/v1/state"))
    let end = ContinuousClock.now.advanced(by: .seconds(10))
    while ContinuousClock.now < end {
      let (data, _) = try await URLSession.shared.data(from: url)
      let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
      let settings = (body["data"] as? [String: Any])?["settings"] as? [String: Any]
      if settings?["timezone"] as? String == expected { return }
      try await Task.sleep(for: .milliseconds(100))
    }
    XCTFail("The service did not save \(expected).")
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

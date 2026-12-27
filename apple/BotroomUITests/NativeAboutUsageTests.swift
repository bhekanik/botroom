#if os(iOS)
import Foundation
import XCTest

final class NativeAboutUsageTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_ABOUT_USAGE_CHECK"] == "1", let value = env["BOTROOM_NATIVE_ABOUT_USAGE_ORIGIN"] else {
      throw XCTSkip("Requires the disposable About you and usage fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testAnEntryIsAddedChangedRestoredAndForgotten() async throws {
    for theme in ["light", "dark"] {
      try await Self.reset(at: origin)
      let app = launch(theme)
      openAboutYou(app)
      capture(app, "about-top-\(theme)")

      more("I’m vegetarian", in: app, choose: "Edit")
      replace(app, with: "I’m vegan")
      capture(app, "about-edit-\(theme)")
      save(app)
      XCTAssertTrue(app.staticTexts["I’m vegan"].waitForExistence(timeout: 10))
      reach(app.buttons["settings.aboutYou.why.food"], in: app).tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Before: “I’m vegetarian”'")).firstMatch.waitForExistence(timeout: 5), app.debugDescription)
      capture(app, "about-why-\(theme)")
      more("I’m vegan", in: app, choose: "Edit")
      replace(app, with: "I’m vegetarian")
      save(app)
      XCTAssertTrue(app.staticTexts["I’m vegetarian"].waitForExistence(timeout: 10))
      more("I’m vegetarian", in: app, choose: "Pin")
      XCTAssertTrue(app.staticTexts["Pinned, I’m vegetarian"].waitForExistence(timeout: 10), app.debugDescription)

      top(app.buttons["settings.aboutYou.add"], in: app).tap()
      let field = element("settings.aboutYou.text", in: app)
      field.typeText("I run on Sundays")
      save(app)
      more("I run on Sundays", in: app, choose: "Forget…")
      XCTAssertTrue(element("settings.aboutYou.warning", in: app).exists)
      _ = reach(app.buttons["settings.aboutYou.forget"], in: app)
      capture(app, "about-forget-\(theme)")
      app.buttons["settings.aboutYou.forget"].tap()
      XCTAssertTrue(app.staticTexts["I run on Sundays"].waitForNonExistence(timeout: 10))
      _ = top(app.staticTexts["Forgotten. Your bots no longer use it."], in: app)

      let toggle = top(app.switches["settings.aboutYou.enabled"], in: app)
      toggle.switches.firstMatch.tap()
      expect(toggle, value: "0")
      toggle.switches.firstMatch.tap()
      expect(toggle, value: "1")
      app.terminate()
    }
  }

  @MainActor func testALostEditIsNotSentAgainAndAStaleOneShowsTheReason() async throws {
    try await Self.reset(at: origin, ["lose_reply": true])
    let app = launch("light")
    openAboutYou(app)
    more("I’m vegetarian", in: app, choose: "Edit")
    replace(app, with: "I’m vegan")
    save(app)
    XCTAssertTrue(app.staticTexts["I’m vegan"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["settings.aboutYou.retry"].exists)
    let sent = try await Self.posts(at: origin)
    XCTAssertEqual(sent.count, 1)
    app.terminate()

    try await Self.reset(at: origin, ["stale": true])
    let stale = launch("light")
    openAboutYou(stale)
    more("I’m vegetarian", in: stale, choose: "Edit")
    replace(stale, with: "I’m vegan")
    stale.buttons["settings.aboutYou.save"].tap()
    XCTAssertTrue(stale.staticTexts["This changed since you opened it. Reopen About you and try again."].firstMatch.waitForExistence(timeout: 10), stale.debugDescription)
    capture(stale, "about-stale")
    stale.buttons["Cancel"].tap()
    XCTAssertTrue(stale.staticTexts["I’m vegetarian"].waitForExistence(timeout: 5))
  }

  @MainActor func testAnEmptyAboutYouAndTheExport() async throws {
    try await Self.reset(at: origin, ["entries": [[String: Any]]()])
    let app = launch("light")
    openAboutYou(app)
    XCTAssertFalse(app.buttons["settings.aboutYou.export"].exists)
    capture(app, "about-empty")
    app.terminate()
    try await Self.reset(at: origin)
    let full = launch("dark")
    openAboutYou(full)
    full.buttons["settings.aboutYou.export"].tap()
    let picker = full.navigationBars.buttons["Move"].firstMatch, saver = full.buttons["Save"].firstMatch, export = full.buttons["Export"].firstMatch
    let shown = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in picker.exists || saver.exists || export.exists }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 15), .completed, full.debugDescription)
    capture(full, "about-export")
  }

  @MainActor func testALimitIsSetAndRemovedAndAFixedCostComesAndGoes() async throws {
    for theme in ["light", "dark"] {
      try await Self.reset(at: origin)
      let app = launch(theme)
      openUsage(app)
      capture(app, "usage-top-\(theme)")
      reach(app.buttons["settings.usage.set.overall"], in: app).tap()
      let amount = app.textFields["settings.usage.amount"]
      XCTAssertTrue(amount.waitForExistence(timeout: 10))
      amount.tap()
      amount.typeText("0")
      app.buttons["settings.usage.save"].tap()
      XCTAssertTrue(app.staticTexts["Set at least $0.01, or remove the limit."].waitForExistence(timeout: 5), app.debugDescription)
      amount.typeText(".50")
      capture(app, "usage-limit-\(theme)")
      app.buttons["settings.usage.save"].tap()
      let row = element("settings.usage.budget.overall", in: app)
      expectLabel(row, contains: "of $0.50")
      XCTAssertTrue(row.label.contains("Limit reached"), row.label)
      capture(app, "usage-reached-\(theme)")
      reach(app.buttons["settings.usage.remove.overall"], in: app).tap()
      XCTAssertTrue(app.alerts["Remove the overall monthly limit?"].waitForExistence(timeout: 5))
      XCTAssertTrue(app.alerts.staticTexts["Paid work across all services won’t stop at $0.50 any more."].exists)
      capture(app, "usage-remove-\(theme)")
      app.alerts.buttons["Remove limit"].tap()
      expectLabel(row, contains: "no limit")

      reach(app.buttons["settings.usage.addFixed"], in: app).tap()
      let name = app.textFields["settings.usage.fixedName"]
      XCTAssertTrue(name.waitForExistence(timeout: 10))
      name.tap()
      name.typeText("Server")
      amount.tap()
      amount.typeText("12")
      app.buttons["settings.usage.save"].tap()
      XCTAssertTrue(app.buttons["Remove Server"].waitForExistence(timeout: 10))
      capture(app, "usage-fixed-\(theme)")
      reach(app.buttons["Remove Server"], in: app).tap()
      app.alerts.buttons["Stop counting"].tap()
      XCTAssertTrue(app.buttons["Remove Server"].waitForNonExistence(timeout: 10))

      let chart = reach(element("settings.usage.chart", in: app), in: app)
      XCTAssertTrue(chart.label.hasPrefix("Money per day, December 2026. Total $"), chart.label)
      capture(app, "usage-chart-\(theme)")
      reach(app.buttons["settings.usage.table"], in: app).tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Fri 18 Dec'")).firstMatch.waitForExistence(timeout: 5)
        || app.otherElements.matching(NSPredicate(format: "label BEGINSWITH 'Fri 18 Dec'")).firstMatch.exists, app.debugDescription)
      capture(app, "usage-table-\(theme)")
      _ = reach(element("settings.usage.bot.dev", in: app), in: app)
      _ = reach(element("settings.usage.bot.removed", in: app), in: app)
      capture(app, "usage-bots-\(theme)")
      _ = reach(app.buttons["Show all 7"], in: app)
      capture(app, "usage-runs-\(theme)")
      let sent = try await Self.posts(at: origin).compactMap { $0["path"] as? String }
      XCTAssertEqual(sent, ["/api/v1/budgets", "/api/v1/budgets", "/api/v1/fixed-costs", "/api/v1/fixed-costs/fixed-1/remove"])
      app.terminate()
    }
  }

  @MainActor func testALostFixedCostAMemberAndAnEmptyMonth() async throws {
    try await Self.reset(at: origin, ["lose_reply": true])
    let app = launch("light")
    openUsage(app)
    reach(app.buttons["settings.usage.addFixed"], in: app).tap()
    let name = app.textFields["settings.usage.fixedName"]
    XCTAssertTrue(name.waitForExistence(timeout: 10))
    name.tap()
    name.typeText("Domain")
    app.textFields["settings.usage.amount"].tap()
    app.textFields["settings.usage.amount"].typeText("2")
    app.buttons["settings.usage.save"].tap()
    XCTAssertTrue(app.buttons["Remove Domain"].waitForExistence(timeout: 10))
    let sent = try await Self.posts(at: origin)
    XCTAssertEqual(sent.count, 1)
    top(app.buttons["settings.usage.previous"], in: app).tap()
    expectLabel(element("settings.usage.month", in: app), contains: "November 2026")
    app.buttons["settings.usage.thisMonth"].tap()
    expectLabel(element("settings.usage.month", in: app), contains: "December 2026")
    app.terminate()

    try await Self.reset(at: origin, ["owner": false, "empty": true])
    let member = launch("dark")
    openUsage(member)
    XCTAssertTrue(member.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'No costs yet this month'")).firstMatch.waitForExistence(timeout: 10), member.debugDescription)
    for _ in 0..<6 { member.swipeUp() }
    XCTAssertFalse(member.buttons["settings.usage.addFixed"].exists)
    XCTAssertTrue(member.buttons["settings.usage.set.web_search"].exists)
    capture(member, "usage-member-empty")
  }

  @MainActor func testLargestTextKeepsEveryControlReachable() async throws {
    try await Self.reset(at: origin)
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openAboutYou(app)
    capture(app, "about-ax")
    _ = reach(app.buttons["settings.aboutYou.more.health"], in: app)
    capture(app, "about-row-ax")
    app.terminate()
    let usage = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openUsage(usage)
    capture(usage, "usage-ax")
    _ = reach(usage.buttons["settings.usage.remove.openrouter"], in: usage)
    capture(usage, "usage-limit-ax")
    _ = reach(element("settings.usage.bot.dev", in: usage, wait: 1), in: usage, swipes: 60)
    capture(usage, "usage-bots-ax")
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func openAboutYou(_ app: XCUIApplication) {
    open("settings.aboutYou", in: app)
    XCTAssertTrue(app.switches["settings.aboutYou.enabled"].waitForExistence(timeout: 15), app.debugDescription)
  }

  @MainActor private func openUsage(_ app: XCUIApplication) {
    open("settings.usage", in: app)
    XCTAssertTrue(app.descendants(matching: .any)["settings.usage.budget.overall"].waitForExistence(timeout: 15)
      || app.descendants(matching: .any)["settings.usage.spent"].waitForExistence(timeout: 5), app.debugDescription)
  }

  @MainActor private func open(_ id: String, in app: XCUIApplication) {
    let account = app.buttons["home.accountRow"]
    XCTAssertTrue(account.waitForExistence(timeout: 20))
    account.tap()
    reach(element(id, in: app), in: app).tap()
  }

  @MainActor private func more(_ text: String, in app: XCUIApplication, choose item: String) {
    let menu = app.buttons["More for \(text)"].firstMatch
    _ = menu.waitForExistence(timeout: 10)
    reach(menu, in: app).tap()
    let choice = app.buttons[item].firstMatch
    XCTAssertTrue(choice.waitForExistence(timeout: 5), app.debugDescription)
    choice.tap()
  }

  @MainActor private func replace(_ app: XCUIApplication, with words: String) {
    let field = element("settings.aboutYou.text", in: app)
    XCTAssertTrue(field.waitForExistence(timeout: 10), app.debugDescription)
    let old = (field.value as? String) ?? ""
    field.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.9)).tap()
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count) + words)
    XCTAssertEqual(field.value as? String, words)
  }

  @MainActor private func save(_ app: XCUIApplication) {
    let button = app.buttons["settings.aboutYou.save"]
    button.tap()
    XCTAssertTrue(button.waitForNonExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func top(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    let bar = app.navigationBars.firstMatch
    func clear() -> Bool { element.exists && element.isHittable && (!bar.exists || element.frame.minY > bar.frame.maxY) }
    for _ in 0..<24 where !clear() { app.swipeDown(velocity: .slow) }
    XCTAssertTrue(clear(), app.debugDescription)
    return element
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication, wait: TimeInterval = 10) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    _ = found.waitForExistence(timeout: wait)
    return found
  }

  @MainActor private func reach(_ element: XCUIElement, in app: XCUIApplication, swipes: Int = 24) -> XCUIElement {
    for _ in 0..<swipes {
      if element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 40 { break }
      app.swipeUp(velocity: .slow)
    }
    XCTAssertTrue(element.exists && element.isHittable, app.debugDescription)
    return element
  }

  @MainActor private func expect(_ element: XCUIElement, value: String) {
    let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@ AND isEnabled == true", value), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 10), .completed)
  }

  @MainActor private func expectLabel(_ element: XCUIElement, contains words: String) {
    let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", words), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 10), .completed, element.exists ? element.label : "missing")
  }

  private static func reset(at origin: String, _ options: [String: Any] = [:]) async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__reset")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: options)
    _ = try await URLSession.shared.data(for: request)
  }

  private static func posts(at origin: String) async throws -> [[String: Any]] {
    let (data, _) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: origin + "/__posts")))
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    return try XCTUnwrap(body["data"] as? [[String: Any]])
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

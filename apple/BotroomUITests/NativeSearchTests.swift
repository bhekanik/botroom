#if os(iOS)
import Foundation
import XCTest

final class NativeSearchTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_SEARCH_CHECK"] == "1", let value = env["BOTROOM_NATIVE_SEARCH_ORIGIN"] else {
      throw XCTSkip("Requires the disposable search fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  private static let found = "I sent your CV to the Berlin studio on Monday."

  @MainActor func testAMessageAboveTheNewestPageIsFoundAndOpened() async throws {
    for theme in ["light", "dark"] {
      try await Self.reset(at: origin)
      let app = launch(theme)
      openSearch(app)
      capture(app, "search-empty-\(theme)")
      type("Berlin CV", in: app)
      let result = app.buttons["search.result.journal:42"]
      XCTAssertTrue(result.waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertTrue(result.label.hasPrefix("Message, PA, "), result.label)
      capture(app, "search-results-\(theme)")
      result.tap()
      let message = text(Self.found, in: app)
      XCTAssertTrue(message.waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "search-landing-\(theme)")
      let visible = app.frame.insetBy(dx: 0, dy: 40)
      try await Task.sleep(for: .seconds(2))
      XCTAssertTrue(visible.contains(CGPoint(x: message.frame.midX, y: message.frame.minY)), "\(message.frame)")
      XCTAssertTrue(app.buttons["Jump to latest"].exists)
      XCTAssertFalse(app.textFields["search.field"].exists)
      capture(app, "search-landed-\(theme)")
      let events = try await Self.events(at: origin)
      XCTAssertEqual(events.map { $0["event"] }, ["opened", "result_opened"])
      XCTAssertEqual(events.last?["kind"], "message")
      XCTAssertEqual(Set(events.compactMap { $0["session"] }).count, 1)
      app.buttons["Jump to latest"].tap()
      XCTAssertTrue(app.buttons["Jump to latest"].waitForNonExistence(timeout: 10))
      app.terminate()
    }
  }

  @MainActor func testFiltersGroupsAndEmptyStates() async throws {
    try await Self.reset(at: origin)
    let app = launch("light")
    openSearch(app)
    type("cv", in: app)
    XCTAssertTrue(app.buttons["search.result.journal:42"].waitForExistence(timeout: 10))
    let clear = app.buttons["Clear search"]
    XCTAssertTrue(clear.isHittable)
    XCTAssertGreaterThanOrEqual(clear.frame.width, 44)
    XCTAssertGreaterThanOrEqual(clear.frame.height, 44)
    let field = app.textFields["search.field"]
    XCTAssertGreaterThanOrEqual(field.frame.width, 100)
    XCTAssertLessThanOrEqual(field.frame.maxX, clear.frame.minX)
    app.buttons["search.filter.Kind"].tap()
    app.buttons["Artifacts"].tap()
    XCTAssertTrue(app.buttons["search.result.journal:42"].waitForNonExistence(timeout: 10))
    let artifact = app.buttons["search.result.artifact:a1"]
    XCTAssertTrue(artifact.waitForExistence(timeout: 5))
    capture(app, "search-kind-light")
    app.buttons["search.clear.Kind"].tap()
    XCTAssertTrue(app.buttons["search.result.journal:42"].waitForExistence(timeout: 10))
    app.buttons["search.filter.Bot"].tap()
    app.buttons["Chef"].tap()
    XCTAssertTrue(app.staticTexts["Nothing matches that in this bot"].waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "search-none-light")
    app.buttons["search.widen"].tap()
    XCTAssertTrue(app.buttons["search.result.journal:42"].waitForExistence(timeout: 10))
    try await Self.reset(at: origin, mode: "failing")
    type(" berlin", in: app)
    XCTAssertTrue(app.staticTexts["Search didn’t load."].waitForExistence(timeout: 10))
    capture(app, "search-failed-light")
    try await Self.reset(at: origin)
    app.buttons["search.retry"].tap()
    XCTAssertTrue(app.buttons["search.result.journal:42"].waitForExistence(timeout: 10))
    app.buttons["search.cancel"].tap()
    XCTAssertTrue(app.textFields["search.field"].waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.descendants(matching: .any)["roster"].exists)
  }

  @MainActor func testLargestTextKeepsResultsReadable() async throws {
    try await Self.reset(at: origin)
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openSearch(app)
    type("cv", in: app)
    XCTAssertTrue(app.buttons["search.result.journal:42"].waitForExistence(timeout: 10))
    capture(app, "search-ax")
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme,
                           "-BotroomTranscriptPageSize", "60"] + extra
    app.launch()
    return app
  }

  @MainActor private func openSearch(_ app: XCUIApplication) {
    let button = app.buttons["home.search"]
    XCTAssertTrue(button.waitForExistence(timeout: 20))
    XCTAssertGreaterThan(button.frame.midX, app.frame.maxX - app.frame.width / 3)
    XCTAssertGreaterThan(button.frame.midY, app.frame.maxY - app.frame.height / 3)
    XCTAssertLessThan(app.buttons["home.newBot"].frame.midX, app.frame.midX)
    XCTAssertLessThan(app.buttons["home.newGroup"].frame.midX, app.frame.midX)
    button.tap()
    XCTAssertTrue(app.textFields["search.field"].waitForExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func type(_ words: String, in app: XCUIApplication) {
    let field = app.textFields["search.field"]
    if app.keyboards.count == 0 { field.tap() }
    let tip = app.buttons["Continue"]
    if tip.waitForExistence(timeout: 1) { tip.tap() }
    field.typeText(words)
  }

  @MainActor private func text(_ start: String, in app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ OR value BEGINSWITH %@", start, start)).firstMatch
  }

  private static func reset(at origin: String, mode: String = "ok") async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__reset")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["mode": mode])
    _ = try await URLSession.shared.data(for: request)
  }

  private static func events(at origin: String) async throws -> [[String: String]] {
    let (data, _) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: origin + "/__events")))
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    return try XCTUnwrap(body["data"] as? [[String: String]])
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

#if os(iOS)
import Foundation
import XCTest

final class NativeAskCardsTests: XCTestCase {
  private var origin = ""
  private var audit = URL(filePath: "/")

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_CARDS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_CARDS_ORIGIN"], let file = env["BOTROOM_NATIVE_CARDS_AUDIT"] else {
      throw XCTSkip("Requires the disposable answer-cards fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    audit = URL(filePath: file)
    continueAfterFailure = false
  }

  @MainActor func testAQuestionIsAnsweredStepByStepAndOnlyByItsOwnControls() throws {
    try scenario("question-pending")
    let app = open()
    let option = app.buttons["card.option.B"]
    XCTAssertTrue(option.waitForExistence(timeout: 20), app.debugDescription)
    let composer = app.descendants(matching: .any).matching(identifier: "composer.field").firstMatch
    composer.tap()
    composer.typeText("Use the work one")
    app.buttons["composer.send"].tap()
    XCTAssertTrue(eventually { try self.posts("/messages").count == 1 })
    XCTAssertTrue(app.buttons["card.saveAnswer"].exists, "A message from the composer leaves the question waiting.")
    XCTAssertEqual(try posts("/answer").count, 0)

    app.buttons["card.saveAnswer"].tap()
    XCTAssertTrue(app.staticTexts["card.problem"].waitForExistence(timeout: 5))
    option.tap()
    XCTAssertTrue(option.isSelected)
    app.buttons["card.saveAnswer"].tap()
    let back = app.buttons["card.back"]
    XCTAssertTrue(back.waitForExistence(timeout: 10))
    capture(app, "question-step")
    back.tap()
    XCTAssertTrue(option.waitForExistence(timeout: 10) && option.isSelected, "Back shows the saved answer.")
    app.buttons["card.saveAnswer"].tap()
    XCTAssertTrue(back.waitForExistence(timeout: 10))
    let field = app.descendants(matching: .any).matching(identifier: "card.answer").firstMatch
    field.tap()
    field.typeText("Friday\nor Monday")
    capture(app, "question-keyboard")
    XCTAssertEqual(try posts("/answer").count, 3, "Return adds a line and saves nothing.")
    app.buttons["card.saveAnswer"].tap()
    let record = app.descendants(matching: .any)["card.record"]
    XCTAssertTrue(record.waitForExistence(timeout: 10))
    XCTAssertTrue(record.label.hasPrefix("You answered: alex@work.example · Friday"), record.label)
    let sent = try posts("/answer")
    XCTAssertEqual(sent.map { $0["action"] as? String }, ["answer", "back", "answer", "answer"])
    XCTAssertEqual(sent.map { $0["expectedRevision"] as? Int }, [0, 1, 2, 3])
  }

  @MainActor func testATimezoneIsChosenAndSavedOnce() throws {
    try scenario("setting-pending")
    let app = open()
    let picker = app.buttons["card.timezone"]
    XCTAssertTrue(picker.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertEqual(picker.value as? String, "Johannesburg — Africa/Johannesburg")
    picker.tap()
    let search = app.searchFields.firstMatch
    XCTAssertTrue(search.waitForExistence(timeout: 5))
    search.tap()
    search.typeText("tokyo")
    capture(app, "setting-picker")
    app.buttons["card.timezone.Asia/Tokyo"].tap()
    XCTAssertTrue(app.buttons["card.saveTimezone"].waitForExistence(timeout: 5))
    XCTAssertEqual(picker.value as? String, "Tokyo — Asia/Tokyo")
    XCTAssertTrue(app.buttons["card.timezone.device"].exists)
    capture(app, "setting-chosen")
    XCTAssertEqual(try posts("/answer").count, 0, "Choosing saves nothing.")
    app.buttons["card.saveTimezone"].tap()
    let record = app.descendants(matching: .any)["card.record"]
    XCTAssertTrue(record.waitForExistence(timeout: 10))
    XCTAssertTrue(record.label.hasPrefix("Timezone saved: Asia/Tokyo"), record.label)
    XCTAssertEqual(try posts("/answer").map { $0["timezone"] as? String }, ["Asia/Tokyo"])
  }

  @MainActor func testAScheduleIsAddedOnceEvenWhenTheReplyIsLost() throws {
    try scenario("schedule-pending", loseReply: true)
    let app = open()
    let change = app.buttons["card.changeIt"]
    XCTAssertTrue(change.waitForExistence(timeout: 20), app.debugDescription)
    change.tap()
    let record = app.descendants(matching: .any)["card.record"]
    XCTAssertTrue(record.waitForExistence(timeout: 10))
    XCTAssertTrue(record.label.hasPrefix("You approved a schedule: Send me the day’s plan"), record.label)
    XCTAssertEqual(try posts("/decision").map { $0["approved"] as? Bool }, [true])
  }

  @MainActor func testScheduleChangesAreDeclined() throws {
    try scenario("change-pending")
    let app = open()
    let keep = app.buttons["card.dontChange"]
    XCTAssertTrue(keep.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertTrue(app.staticTexts["Change PA’s schedules?"].exists)
    keep.tap()
    let record = app.descendants(matching: .any)["card.record"]
    XCTAssertTrue(record.waitForExistence(timeout: 10))
    XCTAssertTrue(record.label.hasPrefix("You declined 2 schedule changes: PA’s schedules"), record.label)
    XCTAssertEqual(try posts("/decision").map { $0["approved"] as? Bool }, [false])
  }

  @MainActor func testAQuestionThatMovedOnSaysSoAndSendsNothingElse() throws {
    try scenario("question-pending", changed: true)
    let app = open()
    let option = app.buttons["card.option.A"]
    XCTAssertTrue(option.waitForExistence(timeout: 20), app.debugDescription)
    option.tap()
    app.buttons["card.saveAnswer"].tap()
    let notice = app.descendants(matching: .any)["card.notice"]
    XCTAssertTrue(notice.waitForExistence(timeout: 10))
    XCTAssertEqual(notice.label, "This question changed since you opened it. Read it again, then answer.")
    XCTAssertTrue(option.isSelected, "The answer is kept.")
    XCTAssertEqual(try posts("/answer").count, 1)
  }

  @MainActor func testCapturesEveryStateInBothThemes() throws {
    for theme in ["light", "dark"] {
      for name in ["question-pending", "question-step", "question-settled", "question-expired", "setting-pending", "schedule-pending", "schedule-watch",
                   "schedule-passed", "change-pending", "change-waiting", "change-stale"] {
        try scenario(name)
        let app = open(theme)
        let card = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'card.record' OR identifier BEGINSWITH 'card.intent-' OR identifier BEGINSWITH 'card.setting-' OR identifier BEGINSWITH 'card.schedule-'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20), name)
        Thread.sleep(forTimeInterval: 1)
        capture(app, "\(name)-\(theme)")
        app.terminate()
      }
    }
  }

  @MainActor func testCapturesLargeText() throws {
    for name in ["question-step", "setting-pending", "schedule-pending", "change-pending"] {
      try scenario(name)
      let app = open("light", size: "UICTContentSizeCategoryAccessibilityXL")
      let button = app.buttons.matching(NSPredicate(format: "identifier IN {'card.saveAnswer', 'card.saveTimezone', 'card.changeIt'}")).firstMatch
      XCTAssertTrue(button.waitForExistence(timeout: 20), name)
      Thread.sleep(forTimeInterval: 1)
      capture(app, "\(name)-ax3")
      app.terminate()
    }
  }

  @MainActor private func open(_ theme: String = "light", size: String? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                           "--native-home-fixture-open", "bot:pa", "-appearance.colorScheme", theme]
      + (size.map { ["-UIPreferredContentSizeCategoryName", $0] } ?? [])
    app.launch()
    return app
  }

  private func scenario(_ name: String, changed: Bool = false, loseReply: Bool = false) throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__scenario")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["name": name, "changed": changed, "loseReply": loseReply])
    let done = expectation(description: "scenario")
    URLSession.shared.dataTask(with: request) { _, _, _ in done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
  }

  private func posts(_ suffix: String) throws -> [[String: Any]] {
    let rows = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: audit)) as? [[String: Any]])
    return rows.filter { ($0["path"] as? String)?.hasSuffix(suffix) == true }.compactMap { $0["body"] as? [String: Any] }
  }

  private func eventually(_ check: () throws -> Bool) -> Bool {
    for _ in 0..<50 {
      if (try? check()) == true { return true }
      Thread.sleep(forTimeInterval: 0.2)
    }
    return false
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

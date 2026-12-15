#if os(iOS)
import Foundation
import XCTest

final class NativeReviewCardsTests: XCTestCase {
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

  @MainActor func testASkillIsEditedAndSavedOnce() throws {
    try scenario("skill-pending")
    let app = open()
    let save = app.buttons["card.saveSkill"]
    XCTAssertTrue(save.waitForExistence(timeout: 20), app.debugDescription)
    tap(app, app.buttons["card.skill.choose"])
    let dev = app.switches["card.skill.bot.dev"]
    XCTAssertTrue(dev.waitForExistence(timeout: 5))
    reveal(app, dev)
    dev.switches.firstMatch.exists ? dev.switches.firstMatch.tap() : dev.tap()
    XCTAssertTrue(eventually { app.staticTexts["card.skill.audience"].label == "For DevBot, PA" }, app.staticTexts["card.skill.audience"].label)
    capture(app, "skill-bots")
    tap(app, app.buttons["card.edit"])
    let name = app.descendants(matching: .any).matching(identifier: "card.skill.name").firstMatch
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    name.tap()
    name.typeText(" and reminders")
    capture(app, "skill-editing")
    app.buttons["card.skill.done"].tap()
    XCTAssertTrue(app.staticTexts["card.skill.edited"].waitForExistence(timeout: 5))
    XCTAssertEqual(try posts("/approve").count, 0, "Editing saves nothing.")
    tap(app, save)
    let record = app.descendants(matching: .any)["card.record"]
    XCTAssertTrue(record.waitForExistence(timeout: 10))
    XCTAssertTrue(record.label.hasPrefix("Skill saved: Council tax bills"), record.label)
    let sent = try posts("/approve")
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(sent[0]["chatId"] as? String, "chat-pa")
    let edit = try XCTUnwrap(sent[0]["edit"] as? [String: Any])
    XCTAssertEqual(Set(edit.keys), ["name", "scope"])
    XCTAssertTrue((edit["name"] as? String)?.contains("and reminders") == true)
  }

  @MainActor func testACancelledEditSavesTheDraftAsItWas() throws {
    try scenario("skill-update", loseReply: true)
    let app = open()
    let save = app.buttons["card.saveSkill"]
    XCTAssertTrue(save.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertTrue(app.staticTexts["Instructions, before and after"].exists)
    tap(app, app.buttons["card.edit"])
    let name = app.descendants(matching: .any).matching(identifier: "card.skill.name").firstMatch
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    name.tap()
    name.typeText("X")
    app.buttons["card.skill.cancel"].tap()
    XCTAssertTrue(gone(name))
    tap(app, save)
    let record = app.descendants(matching: .any)["card.record"]
    XCTAssertTrue(record.waitForExistence(timeout: 10))
    XCTAssertTrue(record.label.hasPrefix("Skill updated: Council tax bills"), record.label)
    let sent = try posts("/approve")
    XCTAssertEqual(sent.count, 1, "A lost reply is read back and never sent again.")
    XCTAssertNil(sent[0]["edit"])
  }

  @MainActor func testASkillIsDismissedOnce() throws {
    try scenario("skill-pending")
    let app = open()
    let dismiss = app.buttons["card.dismissSkill"]
    XCTAssertTrue(dismiss.waitForExistence(timeout: 20), app.debugDescription)
    tap(app, dismiss)
    XCTAssertTrue(recordLine(app).hasPrefix("Skill draft dismissed: Council tax bills"))
    XCTAssertEqual(try posts("/reject").count, 1)
  }

  @MainActor func testANoteARuleAndAPreferenceAreEachAllowedOnce() throws {
    for (name, words) in [("knowledge-pending", "Share this exact note"), ("rule-pending", "Save this rule"), ("preference-pending", "Change it")] {
      try scenario(name)
      let app = open()
      let allow = app.buttons["card.allow"]
      XCTAssertTrue(allow.waitForExistence(timeout: 20), name)
      XCTAssertEqual(allow.label, words)
      app.buttons["card.disclosure"].tap()
      XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "card.exact").firstMatch.waitForExistence(timeout: 5), name)
      capture(app, "\(name)-exact")
      tap(app, allow)
      XCTAssertTrue(gone(allow), name)
      let sent = try posts("/decision")
      XCTAssertEqual(sent.count, 1, name)
      XCTAssertEqual(sent[0]["decision"] as? String, "allow")
      XCTAssertEqual(sent[0]["fingerprint"] as? String, "fp-review")
      app.terminate()
    }
  }

  @MainActor func testEachReviewIsDeclinedOnceAndLeavesItsLine() throws {
    for (name, line) in [("knowledge-pending", "You denied: share this note with the workspace"), ("rule-pending", "You denied: save this permission rule"),
                         ("preference-pending", "You denied: change this preference"), ("sheet-pending", "You denied: Create the spreadsheet")] {
      try scenario(name)
      let app = open()
      let deny = app.buttons.matching(NSPredicate(format: "identifier IN {'card.deny', 'card.dontRun'}")).firstMatch
      XCTAssertTrue(deny.waitForExistence(timeout: 20), name)
      tap(app, deny)
      XCTAssertTrue(recordLine(app).hasPrefix(line), name)
      XCTAssertEqual(try posts("/decision").map { $0["decision"] as? String }, ["deny"])
      app.terminate()
    }
  }

  @MainActor func testASheetIsMadeOnceEvenWhenTheReplyIsLost() throws {
    try scenario("sheet-pending", loseReply: true)
    let app = open()
    let run = app.buttons["card.runOnce"]
    XCTAssertTrue(run.waitForExistence(timeout: 20), app.debugDescription)
    tap(app, run)
    XCTAssertTrue(gone(run))
    XCTAssertEqual(try posts("/decision").map { $0["decision"] as? String }, ["allow"])
  }

  @MainActor func testACardThatChangedOrExpiredSaysSoAndSendsNothingElse() throws {
    try scenario("rule-pending", changed: true)
    var app = open()
    XCTAssertTrue(app.buttons["card.allow"].waitForExistence(timeout: 20))
    tap(app, app.buttons["card.allow"])
    let notice = app.descendants(matching: .any)["card.notice"]
    XCTAssertTrue(notice.waitForExistence(timeout: 10))
    XCTAssertEqual(notice.label, "This approval changed since you opened it. Read it again, then decide.")
    XCTAssertEqual(try posts("/decision").count, 1)
    app.terminate()

    try scenario("skill-pending", expired: true)
    app = open()
    XCTAssertTrue(app.buttons["card.saveSkill"].waitForExistence(timeout: 20))
    tap(app, app.buttons["card.saveSkill"])
    XCTAssertTrue(recordLine(app).hasPrefix("Skill draft lapsed: Council tax bills"))
    XCTAssertEqual(try posts("/approve").count, 1)
  }

  @MainActor func testCapturesEveryStateInBothThemes() throws {
    for theme in ["light", "dark"] {
      for name in ["skill-pending", "skill-update", "skill-saved", "skill-lapsed", "knowledge-pending", "rule-pending", "preference-pending", "preference-denied",
                   "sheet-pending", "sheet-check", "sheet-failed"] {
        try scenario(name)
        let app = open(theme)
        let card = app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN {'card.record', 'card.skill-sk1', 'card.policy-p-review'}")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20), name)
        Thread.sleep(forTimeInterval: 1)
        capture(app, "\(name)-\(theme)")
        if name.hasPrefix("skill-pending") || name == "skill-update" {
          app.swipeDown()
          Thread.sleep(forTimeInterval: 1)
          capture(app, "\(name)-top-\(theme)")
          app.swipeUp()
          app.swipeUp()
          tap(app, app.buttons["card.edit"])
          Thread.sleep(forTimeInterval: 1)
          capture(app, "\(name)-editing-\(theme)")
        }
        app.terminate()
      }
    }
  }

  @MainActor func testCapturesLargeText() throws {
    for name in ["skill-update", "preference-pending", "sheet-pending"] {
      try scenario(name)
      let app = open("light", size: "UICTContentSizeCategoryAccessibilityXL")
      let button = app.buttons.matching(NSPredicate(format: "identifier IN {'card.saveSkill', 'card.allow', 'card.runOnce'}")).firstMatch
      XCTAssertTrue(button.waitForExistence(timeout: 20), name)
      Thread.sleep(forTimeInterval: 1)
      capture(app, "\(name)-ax3")
      app.swipeDown()
      Thread.sleep(forTimeInterval: 1)
      capture(app, "\(name)-ax3-top")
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

  @MainActor private func reveal(_ app: XCUIApplication, _ element: XCUIElement) {
    let composer = app.descendants(matching: .any).matching(identifier: "composer.field").firstMatch
    for _ in 0..<8 {
      let frame = element.frame
      let top = app.frame.minY + 110
      let bottom = composer.exists ? composer.frame.minY - 24 : app.frame.maxY - 110
      if frame.minY >= top, frame.maxY <= bottom { return }
      let up = frame.maxY > bottom
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: up ? 0.5 : 0.3))
      let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: up ? 0.3 : 0.5))
      from.press(forDuration: 0.05, thenDragTo: to)
    }
  }

  @MainActor private func tap(_ app: XCUIApplication, _ element: XCUIElement) {
    reveal(app, element)
    element.tap()
  }

  @MainActor private func recordLine(_ app: XCUIApplication) -> String {
    let record = app.descendants(matching: .any)["card.record"]
    return record.waitForExistence(timeout: 10) ? record.label : ""
  }

  @MainActor private func gone(_ element: XCUIElement) -> Bool {
    XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)], timeout: 10) == .completed
  }

  private func scenario(_ name: String, changed: Bool = false, loseReply: Bool = false, expired: Bool = false) throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__scenario")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["name": name, "changed": changed, "loseReply": loseReply, "expired": expired])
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

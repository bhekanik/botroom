#if os(iOS)
import Foundation
import XCTest

final class NativeSmallGapsTests: XCTestCase {
  private var origin = ""
  private var output: URL?

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_SMALL_GAPS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_SMALL_GAPS_ORIGIN"] else { throw XCTSkip("Requires web/e2e/fixture-server.mjs.") }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    output = env["BOTROOM_NATIVE_SMALL_GAPS_OUTPUT"].map { URL(filePath: $0) }
    continueAfterFailure = false
  }

  @MainActor func testACardsFollowUpFillsTheMessageBox() async throws {
    for (theme, size) in [("light", nil), ("dark", nil), ("light", "UICTContentSizeCategoryAccessibilityXXXL")] as [(String, String?)] {
      let app = launch(theme, size: size)
      open("ButlerBot", in: app)
      send("Show me days to follow up", in: app)
      XCTAssertTrue(arrives(app.staticTexts["Pick a day to ask about."], in: app), app.debugDescription)
      let card = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'conversation.card.'")).firstMatch
      XCTAssertTrue(card.waitForExistence(timeout: 10), app.debugDescription)
      let tuesday = app.webViews.buttons["Tuesday"].firstMatch
      XCTAssertTrue(tuesday.waitForExistence(timeout: 15), app.debugDescription)
      let later = app.buttons["Later"]
      if later.exists { later.tap() }
      let transcript = app.descendants(matching: .any).matching(identifier: "conversation.transcript").firstMatch
      let box = app.descendants(matching: .any).matching(identifier: "composer.field").firstMatch
      for _ in 0..<20 {
        guard tuesday.exists else { nudge(transcript, towardNewest: true); continue }
        let button = tuesday.frame
        if button.maxY > box.frame.minY - 12 { nudge(transcript, towardNewest: true) } else if button.minY < transcript.frame.minY + 100 { nudge(transcript, towardNewest: false) } else { break }
      }
      capture(app, "card-\(theme)\(size == nil ? "" : "-largest")")
      tuesday.tap()
      let field = app.descendants(matching: .any).matching(identifier: "composer.field").firstMatch
      let filled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Tell me more about Tuesday"), object: field)
      XCTAssertEqual(XCTWaiter.wait(for: [filled], timeout: 10), .completed, field.debugDescription)
      XCTAssertFalse(app.staticTexts["Tell me more about Tuesday"].exists, "A follow-up is never sent.")
      capture(app, "card-filled-\(theme)\(size == nil ? "" : "-largest")")
      app.terminate()
    }
  }

  @MainActor func testDontRetryStopsTheDoctor() async throws {
    let app = launch("light")
    open("Researcher", in: app)
    send("Plan week", in: app)
    let line = app.staticTexts.matching(identifier: "conversation.doctor").firstMatch
    XCTAssertTrue(arrives(line, in: app, timeout: 60), app.debugDescription)
    capture(app, "doctor-light")
    XCTAssertTrue(line.label.hasPrefix("Botroom will try again"), line.debugDescription)
    let skip = app.buttons["conversation.doctor.skip"]
    XCTAssertTrue(skip.waitForExistence(timeout: 10), app.debugDescription)
    skip.tap()
    let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: line)
    XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed, line.debugDescription)
    XCTAssertFalse(app.staticTexts.matching(identifier: "conversation.doctor.problem").firstMatch.exists)
    capture(app, "doctor-skipped-light")
  }

  @MainActor func testDreamingFromSearch() async throws {
    for theme in ["light", "dark"] {
      let app = launch(theme)
      search("dream", in: app)
      let all = app.descendants(matching: .any).matching(identifier: "search.action.dream-all").firstMatch
      XCTAssertTrue(all.waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.staticTexts["Dream now (ButlerBot)"].exists, "Typing lists Dream now for every bot.")
      capture(app, "palette-dream-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testHouseholdSharingSwitchesAKey() async throws {
    for (theme, size) in [("light", nil), ("dark", nil), ("light", "UICTContentSizeCategoryAccessibilityXXXL")] as [(String, String?)] {
      let app = launch(theme, size: size)
      let account = app.buttons["home.accountRow"]
      XCTAssertTrue(account.waitForExistence(timeout: 30), app.debugDescription)
      account.tap()
      let row = app.descendants(matching: .any).matching(identifier: "settings.household").firstMatch
      _ = row.waitForExistence(timeout: 20)
      for _ in 0..<10 where !(row.exists && row.isHittable) { app.swipeUp() }
      row.tap()
      let key = app.switches["settings.household.chatgpt"]
      XCTAssertTrue(key.waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "household-\(theme)\(size == nil ? "" : "-largest")")
      if size == nil {
        for _ in 0..<2 {
          key.switches.firstMatch.tap()
          let settled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: key)
          XCTAssertEqual(XCTWaiter.wait(for: [settled], timeout: 15), .completed, key.debugDescription)
          XCTAssertFalse(app.staticTexts.matching(identifier: "settings.service.problem").firstMatch.waitForExistence(timeout: 2), app.debugDescription)
        }
      }
      app.terminate()
    }
  }

  @MainActor private func nudge(_ list: XCUIElement, towardNewest: Bool) {
    let low = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)), high = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
    if towardNewest { low.press(forDuration: 0.05, thenDragTo: high) } else { high.press(forDuration: 0.05, thenDragTo: low) }
    Thread.sleep(forTimeInterval: 0.6)
  }

  @MainActor private func arrives(_ element: XCUIElement, in app: XCUIApplication, timeout: TimeInterval = 30) -> Bool {
    let end = Date.now.addingTimeInterval(timeout)
    while Date.now < end {
      if element.exists { return true }
      let jump = app.buttons["Jump to latest"]
      if jump.exists, jump.isHittable { jump.tap() } else { app.descendants(matching: .any).matching(identifier: "conversation.transcript").firstMatch.swipeUp(velocity: .slow) }
      _ = element.waitForExistence(timeout: 1)
    }
    return element.exists
  }

  @MainActor private func launch(_ theme: String, size: String? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", "fixture-owner", "-appearance.colorScheme", theme]
      + (size.map { ["-UIPreferredContentSizeCategoryName", $0] } ?? [])
    app.launch()
    return app
  }

  @MainActor private func open(_ name: String, in app: XCUIApplication) {
    let row = app.descendants(matching: .any).matching(identifier: "roster.\(name)").firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 30), app.debugDescription)
    row.tap()
    XCTAssertTrue(app.buttons["conversation.header"].waitForExistence(timeout: 15), app.debugDescription)
    let later = app.buttons["Later"]
    if later.waitForExistence(timeout: 2) { later.tap() }
  }

  @MainActor private func send(_ words: String, in app: XCUIApplication) {
    let field = app.descendants(matching: .any).matching(identifier: "composer.field").firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 15), app.debugDescription)
    field.tap()
    app.typeText(words)
    app.buttons["composer.send"].tap()
  }

  @MainActor private func search(_ words: String, in app: XCUIApplication) {
    let button = app.buttons["home.search"]
    XCTAssertTrue(button.waitForExistence(timeout: 30), app.debugDescription)
    button.tap()
    let field = app.textFields["search.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 10), app.debugDescription)
    field.tap()
    app.typeText(words)
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = app.screenshot()
    let attachment = XCTAttachment(screenshot: shot)
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    if let output {
      try? FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
      try? shot.pngRepresentation.write(to: output.appending(path: "iphone-\(name).png"))
    }
  }
}
#endif

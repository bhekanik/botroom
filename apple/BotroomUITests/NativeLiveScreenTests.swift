#if os(iOS)
import Foundation
import XCTest

final class NativeLiveScreenTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_LIVE_CHECK"] == "1", let value = env["BOTROOM_NATIVE_LIVE_ORIGIN"] else {
      throw XCTSkip("Requires web/e2e/fixture-server.mjs with FIXTURE_BOTCOMPUTERS=1 FIXTURE_HOUSEHOLD=1 FIXTURE_LIVE_SOCKET=1.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testTheLiveScreenOpensInTheAppAndTakeOverMatchesTheWeb() throws {
    for theme in ["light", "dark"] {
      let app = launch(theme)
      let live = openLive(app, "computer-tab-\(theme)")
      capture(app, "live-watch-\(theme)")
      XCTAssertTrue(live.label.contains("ButlerBot is working · live"), live.label)

      app.buttons["computer.live.takeOver"].tap()
      let confirm = app.buttons["confirm.run"]
      XCTAssertTrue(confirm.waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", "ButlerBot waits where it is. Botroom stops anything it left running in the computer and reloads the open page. Then the screen is yours until you hand it back.")).firstMatch.exists)
      capture(app, "live-confirm-\(theme)")
      confirm.tap()
      wait(element("computer.live.label", in: app), "label == 'You have control'")
      for control in ["type", "press", "shell", "handBack"] { XCTAssertTrue(app.buttons["computer.live.\(control)"].waitForExistence(timeout: 10), control) }
      XCTAssertEqual(element("computer.live.note", in: app).label, "ButlerBot is waiting while you have control. Click and type on the screen—your input stays on this computer and isn’t sent to the model.")
      wait(element("computer.live.ended", in: app), "label == 'The computer could not open its screen.'")
      capture(app, "live-control-\(theme)")

      app.buttons["computer.live.handBack"].tap()
      wait(element("computer.live.label", in: app), "label == 'ButlerBot is working · live'")
      XCTAssertTrue(app.buttons["computer.live.takeOver"].waitForExistence(timeout: 10))
      app.buttons["computer.live.done"].tap()
      XCTAssertTrue(app.buttons["computer.openLive"].waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertFalse(element("computer.live.screen", in: app).exists)
      app.terminate()
    }
  }

  @MainActor func testLargestTextKeepsTheLiveScreenUsable() throws {
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    _ = openLive(app, "computer-tab-largest-text")
    let screen = element("computer.live.screen", in: app)
    XCTAssertTrue(app.windows.firstMatch.frame.contains(screen.frame), "\(screen.frame)")
    XCTAssertTrue(app.buttons["computer.live.takeOver"].isHittable)
    XCTAssertTrue(app.buttons["computer.live.done"].isHittable)
    capture(app, "live-watch-largest-text")
    app.terminate()
  }

  @MainActor private func openLive(_ app: XCUIApplication, _ tabShot: String) -> XCUIElement {
    let row = app.descendants(matching: .any).matching(identifier: "roster.ButlerBot").firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 30), app.debugDescription)
    row.tap()
    let header = app.buttons["conversation.header"]
    XCTAssertTrue(header.waitForExistence(timeout: 10))
    header.tap()
    let tab = app.buttons["profile.tab.computer"]
    XCTAssertTrue(tab.waitForExistence(timeout: 10), app.debugDescription)
    tab.tap()
    let open = reach(app.buttons["computer.openLive"], in: app)
    XCTAssertFalse(app.buttons["Open the live screen on the web"].exists)
    capture(app, tabShot)
    open.tap()
    let label = element("computer.live.label", in: app)
    XCTAssertTrue(label.waitForExistence(timeout: 15), app.debugDescription)
    wait(element("computer.live.ended", in: app), "label == 'The computer could not open its screen.'")
    XCTAssertTrue(element("computer.live", in: app).exists, app.debugDescription)
    return label
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: id).firstMatch
  }

  @MainActor private func reach(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    _ = element.waitForExistence(timeout: 10)
    for _ in 0..<20 where !(element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 40) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(element.exists && element.isHittable, app.debugDescription)
    return element
  }

  @MainActor private func wait(_ element: XCUIElement, _ format: String) {
    let met = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND \(format)"), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [met], timeout: 20), .completed, element.exists ? "\(element.label)" : "missing: \(format)")
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = app.screenshot()
    let attachment = XCTAttachment(screenshot: shot)
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    if let folder = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_LIVE_OUTPUT"] {
      try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
      try? shot.pngRepresentation.write(to: URL(filePath: folder).appending(path: "\(name).png"))
    }
  }
}
#endif

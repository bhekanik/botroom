#if os(macOS)
import AppKit
import XCTest

final class NerdViewMacTests: XCTestCase {
  @MainActor func testAccountSettingWorkDetailsAndDraftSurviveRelaunch() async throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NERD_MAC_CHECK"] == "1" else { throw XCTSkip("Requires the isolated Nerd view fixture.") }
    let origin = try XCTUnwrap(env["BOTROOM_NERD_ORIGIN"])
    let url = try XCTUnwrap(URL(string: origin))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    continueAfterFailure = false
    _ = NSApplication.shared
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.nerdcheck")
    defer { app.terminate() }
    for theme in ["light", "dark"] {
      let account = "nerd-mac-" + UUID().uuidString
      let launch = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", account,
                    "--conversation-unread-window", "-appearance.colorScheme", theme]
      app.launchArguments = launch
      app.launch()
      app.typeKey("0", modifierFlags: .command)
      XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 15))
      app.typeKey("1", modifierFlags: .command)
      let field = app.descendants(matching: .any)["composer.field"]
      XCTAssertTrue(field.waitForExistence(timeout: 15))
      XCTAssertEqual(field.value as? String, "", "A new synthetic account must start with an empty draft.")
      field.click()
      app.typeText("Keep the Mac draft through Nerd view.")
      XCTAssertEqual(field.value as? String, "Keep the Mac draft through Nerd view.")
      try await Task.sleep(for: .milliseconds(700))
      app.terminate()

      app.launchArguments = launch + ["--native-home-fixture-settings"]
      app.launch()
      app.typeKey("0", modifierFlags: .command)
      let toggle = app.descendants(matching: .any)["settings.nerdView"]
      XCTAssertTrue(toggle.waitForExistence(timeout: 15))
      waitFor(toggle, value: theme == "light" ? "0" : "1")
      if theme == "light" {
        toggle.click()
        if env["BOTROOM_NERD_FAIL_FIRST"] == "1" {
          let retry = app.buttons["settings.nerdRetry"]
          XCTAssertTrue(retry.waitForExistence(timeout: 10))
          waitFor(toggle, value: "0")
          capture(app, "mac-nerd-refused")
          retry.click()
        }
        waitFor(toggle, value: "1")
      } else {
        toggle.click()
        waitFor(toggle, value: "0")
        toggle.click()
        waitFor(toggle, value: "1")
      }
      capture(app, "mac-nerd-appearance-" + theme)
      app.terminate()

      app.launchArguments = launch
      app.launch()
      app.typeKey("0", modifierFlags: .command)
      XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 15))
      app.typeKey("1", modifierFlags: .command)
      XCTAssertTrue(field.waitForExistence(timeout: 15))
      XCTAssertEqual(field.value as? String, "Keep the Mac draft through Nerd view.")
      let workButtons = app.buttons.matching(identifier: "conversation.work")
      XCTAssertTrue(workButtons.firstMatch.waitForExistence(timeout: 15))
      let work = try XCTUnwrap(workButtons.allElementsBoundByIndex.first { $0.isHittable },
                               "The current viewport must expose a work summary.")
      work.click()
      XCTAssertTrue(app.staticTexts["Read a page"].waitForExistence(timeout: 10))
      capture(app, "mac-nerd-details-" + theme)
      app.buttons["Done"].click()
      XCTAssertEqual(field.value as? String, "Keep the Mac draft through Nerd view.")
      app.terminate()
    }
  }

  @MainActor private func waitFor(_ toggle: XCUIElement, value: String) {
    let expected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      let actual = (toggle.value as? NSNumber)?.stringValue ?? toggle.value as? String
      return toggle.isEnabled && actual == value
    }, object: nil)
    let result = XCTWaiter.wait(for: [expected], timeout: 15)
    if result != .completed {
      print("Nerd toggle value=\(String(describing: toggle.value)) enabled=\(toggle.isEnabled)\n\(toggle.debugDescription)")
      capture(XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.nerdcheck"), "mac-nerd-switch-failure")
    }
    XCTAssertEqual(result, .completed)
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let capture = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
    capture.name = name
    capture.lifetime = .keepAlways
    add(capture)
  }
}
#endif

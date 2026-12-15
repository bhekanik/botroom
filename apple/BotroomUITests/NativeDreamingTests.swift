#if os(iOS)
import Foundation
import XCTest

final class NativeDreamingTests: XCTestCase {
  private var origin = ""
  private let bot = "InvestBot"

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_DREAMING_CHECK"] == "1", let value = env["BOTROOM_NATIVE_DREAMING_ORIGIN"] else { throw XCTSkip("Requires web/e2e/fixture-server.mjs.") }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testDreamingIsChangedFromTheProfile() async throws {
    let app = launch("light")
    openProfile(app)
    let exclusion = reach(app.buttons["dream.exclusion"], in: app)
    if exclusion.label == "Include" {
      exclusion.tap()
      wait(app.buttons["dream.exclusion"], "label == 'Exclude from Dreaming'")
    }
    capture(app, "dreaming-light")
    app.buttons["dream.exclusion"].tap()
    wait(app.buttons["dream.exclusion"], "label == 'Include'")
    XCTAssertTrue(app.staticTexts["Excluded from Dreaming"].exists)
    XCTAssertFalse(app.buttons["dream.start"].exists, "Dream now hides while the conversation is excluded.")
    capture(app, "dreaming-excluded-light")
    app.buttons["dream.exclusion"].tap()
    wait(app.buttons["dream.exclusion"], "label == 'Exclude from Dreaming'")

    reach(app.buttons["dream.nightly"], in: app).tap()
    XCTAssertTrue(app.staticTexts["Nightly dreaming"].waitForExistence(timeout: 10), app.debugDescription)
    XCTAssertFalse(app.buttons["dream.confirm"].isEnabled, "Confirm waits for a preview.")
    app.buttons["dream.preview"].tap()
    XCTAssertTrue(app.descendants(matching: .any)["dream.previewed"].waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "nightly-preview-light")
    wait(app.buttons["dream.confirm"], "isEnabled == true")
    app.buttons["dream.confirm"].tap()
    wait(app.buttons["dream.nightly"], "label CONTAINS 'Nightly at 03:00'")
    capture(app, "dreaming-nightly-light")
    app.buttons["dream.nightly"].tap()
    let off = app.buttons["dream.off"]
    XCTAssertTrue(off.waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "nightly-on-light")
    off.tap()
    wait(app.buttons["dream.nightly"], "label CONTAINS 'Off'")

    reach(app.buttons["dream.start"], in: app).tap()
    let last = app.descendants(matching: .any)["dream.last"]
    XCTAssertTrue(last.waitForExistence(timeout: 60), app.debugDescription)
    _ = reach(app.buttons.matching(NSPredicate(format: "label == 'Technical details'")).firstMatch, in: app)
    capture(app, "dreaming-report-light")
    app.terminate()
  }

  @MainActor func testDreamingInDarkAndAtTheLargestTextSize() async throws {
    let dark = launch("dark")
    openProfile(dark)
    _ = reach(dark.buttons["dream.nightly"], in: dark)
    capture(dark, "dreaming-dark")
    dark.buttons["dream.nightly"].tap()
    dark.buttons["dream.preview"].tap()
    XCTAssertTrue(dark.descendants(matching: .any)["dream.previewed"].waitForExistence(timeout: 10), dark.debugDescription)
    capture(dark, "nightly-preview-dark")
    dark.terminate()

    let large = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openProfile(large)
    _ = reach(large.buttons["dream.nightly"], in: large)
    capture(large, "dreaming-largest")
    for _ in 0..<4 { large.swipeUp(velocity: .slow) }
    capture(large, "dreaming-largest-report")
    large.terminate()
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", "fixture-owner", "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func openProfile(_ app: XCUIApplication) {
    let row = app.descendants(matching: .any).matching(identifier: "roster.\(bot)").firstMatch
    XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'roster.'")).firstMatch.waitForExistence(timeout: 30), app.debugDescription)
    for _ in 0..<16 where !(row.exists && row.isHittable) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(row.exists && row.isHittable, app.debugDescription)
    row.tap()
    let header = app.buttons["conversation.header"]
    XCTAssertTrue(header.waitForExistence(timeout: 15))
    header.tap()
    XCTAssertTrue(app.buttons["profile.close"].waitForExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func reach(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    _ = element.waitForExistence(timeout: 15)
    for _ in 0..<14 where !(element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 60) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(element.exists && element.isHittable, app.debugDescription)
    return element
  }

  @MainActor private func wait(_ element: XCUIElement, _ format: String) {
    let met = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND \(format)"), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [met], timeout: 20), .completed, element.exists ? "\(element.label) \(String(describing: element.value))" : "missing: \(format)")
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    if let folder = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_DREAMING_OUTPUT"] {
      try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
      try? app.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "iphone-\(name).png"))
    }
  }
}
#endif

#if os(macOS)
import AppKit
import XCTest

final class MessageContentMacTests: XCTestCase {
  @MainActor func testSignedImageAndOutputActions() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_CONTENT_MAC_CHECK"] == "1" else { throw XCTSkip("Requires the isolated content fixture.") }
    let record = try XCTUnwrap(env["BOTROOM_CONTENT_MAC_OPEN_LOG"])
    continueAfterFailure = false
    _ = NSApplication.shared
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.contentcheck")
    defer { app.terminate() }
    for theme in ["light", "dark"] {
      app.launchArguments = ["--conversation-interactions-origin", "http://127.0.0.1:35810", "--conversation-interactions-bot", "content-bot",
                             "--conversation-content-open-log", record, "-appearance.colorScheme", theme]
      app.launch()
      app.typeKey("0", modifierFlags: .command)
      let page = app.buttons["conversation.output.page-1"]
      let card = app.buttons["conversation.output.card-1"]
      XCTAssertTrue(page.waitForExistence(timeout: 15))
      XCTAssertTrue(card.waitForExistence(timeout: 5))
      let picture = app.buttons["Open original: A walk before lunch"]
      XCTAssertTrue(picture.waitForExistence(timeout: 10), "Only the successfully decoded picture has this action label.")
      let window = app.windows.firstMatch
      let capture = XCTAttachment(screenshot: window.screenshot())
      capture.name = "mac-content-\(theme)"
      capture.lifetime = .keepAlways
      add(capture)
      for row in [page, card] {
        row.click()
        let close = app.buttons["output.close"]
        XCTAssertTrue(close.waitForExistence(timeout: 5))
        close.click()
        XCTAssertTrue(close.waitForNonExistence(timeout: 5))
      }
      XCTAssertFalse(FileManager.default.fileExists(atPath: record), "A page and a card open in the app.")
      app.terminate()
    }
  }
}
#endif

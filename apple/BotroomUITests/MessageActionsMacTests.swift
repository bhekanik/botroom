#if os(macOS)
import AppKit
import XCTest

final class MessageActionsMacTests: XCTestCase {
  @MainActor func testReplyCancelKeepsTheTypedDraft() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_MESSAGE_ACTIONS_CHECK"] == "1" else {
      throw XCTSkip("Requires the isolated Message actions Mac check fixture.")
    }
    continueAfterFailure = false
    let origin = try XCTUnwrap(env["BOTROOM_MESSAGE_ACTIONS_ORIGIN"])
    let botId = try XCTUnwrap(env["BOTROOM_MESSAGE_ACTIONS_BOT"])
    let url = try XCTUnwrap(URL(string: origin))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    _ = NSApplication.shared
    dismissFailedRunnerPrompt()
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.interactioncheck")
    app.launchArguments = ["--conversation-interactions-origin", origin, "--conversation-interactions-bot", botId]
    app.launch()
    XCTAssertTrue(app.staticTexts["Message actions Mac check"].waitForExistence(timeout: 10),
                  "The synthetic conversation must be open before this test sends input.")
    let field = app.descendants(matching: .any)["composer.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String ?? "", "", "Keep an existing draft untouched.")
    let reply = app.buttons.matching(NSPredicate(format: "label == %@", "Reply")).element(boundBy: 1)
    XCTAssertTrue(reply.waitForExistence(timeout: 5))
    reply.click()
    let cancel = app.buttons["Cancel reply"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 5), "Reply must open the quote before typing.")
    let words = "Keep this Mac draft after Cancel"
    field.click()
    field.typeText(words)
    XCTAssertEqual(field.value as? String, words)
    capture(app, "mac-quote-open-with-draft")
    cancel.click()
    XCTAssertTrue(cancel.waitForNonExistence(timeout: 5), "Cancel must remove the quote.")
    XCTAssertEqual(field.value as? String, words, "Cancel removed the typed draft.")
    capture(app, "mac-quote-canceled-draft-kept")
    field.click()
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: words.count))
    XCTAssertEqual(field.value as? String ?? "", "")
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

  @MainActor private func dismissFailedRunnerPrompt() {
    let agent = XCUIApplication(bundleIdentifier: "com.apple.coreservices.uiagent")
    let ownPrompt = agent.staticTexts.matching(NSPredicate(
      format: "value CONTAINS %@ OR label CONTAINS %@", "BotroomUITests-Runner.app", "BotroomUITests-Runner.app")).firstMatch
    if ownPrompt.exists, agent.buttons["Cancel"].exists { agent.buttons["Cancel"].click() }
  }
}
#endif

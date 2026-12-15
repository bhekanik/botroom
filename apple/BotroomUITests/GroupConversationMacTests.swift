#if os(macOS)
import AppKit
import XCTest

final class GroupConversationMacTests: XCTestCase {
  @MainActor func testReplyCancelAndRecipientsKeepTheDraft() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_GROUP_MAC_CHECK"] == "1" else { throw XCTSkip("Requires the isolated group fixture.") }
    let origin = try XCTUnwrap(env["BOTROOM_GROUP_ORIGIN"])
    let groupId = try XCTUnwrap(env["BOTROOM_GROUP_ID"])
    let botName = try XCTUnwrap(env["BOTROOM_GROUP_BOT_NAME"])
    let url = try XCTUnwrap(URL(string: origin))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    continueAfterFailure = false
    _ = NSApplication.shared
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.groupcheck")
    app.launchArguments = ["--group-conversation-fixture", "--group-interactions-origin", origin, "--group-interactions-id", groupId]
    app.launch()
    app.typeKey("0", modifierFlags: .command)
    defer { app.terminate() }
    let field = app.descendants(matching: .any)["group.composer.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    XCTAssertEqual(field.value as? String ?? "", "", "Keep an existing draft untouched.")
    let reply = app.buttons.matching(NSPredicate(format: "label == %@", "Reply")).firstMatch
    XCTAssertTrue(reply.waitForExistence(timeout: 5)); reply.click()
    let cancel = app.buttons["Cancel reply"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 5))
    let words = "Keep the group words after Cancel"
    field.click(); field.typeText(words)
    XCTAssertEqual(field.value as? String, words)
    capture(app, "mac-group-quote")
    cancel.click()
    XCTAssertTrue(cancel.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, words)
    app.buttons["group.recipients"].click()
    let people = app.buttons["People only"]
    XCTAssertTrue(people.waitForExistence(timeout: 5))
    capture(app, "mac-group-recipients")
    app.buttons["Ask \(botName)"].click()
    app.buttons["Done"].click()
    XCTAssertTrue(app.buttons["To: \(botName)"].exists)
    XCTAssertEqual(field.value as? String, words)
    app.buttons["group.recipients"].click()
    people.click(); app.buttons["Done"].click()
    XCTAssertEqual(field.value as? String, words)
    capture(app, "mac-group-cancel-keeps-words")
    field.click()
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: words.count))
    XCTAssertEqual(field.value as? String ?? "", "")
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
    attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
  }
}
#endif

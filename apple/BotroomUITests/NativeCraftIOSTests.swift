#if os(iOS)
import XCTest

final class NativeCraftIOSTests: XCTestCase {
  @MainActor func testNativeFieldsKeepEmailButClearPasswordWhenTheServerChanges() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_CRAFT_CHECK"] == "1" else { throw XCTSkip("Requires local native craft fixtures.") }
    let origin = try loopback(env["BOTROOM_NATIVE_CRAFT_HOME"])
    let second = try loopback(env["BOTROOM_NATIVE_CRAFT_MESSAGES"])
    continueAfterFailure = false
    let app = XCUIApplication()
    defer { app.terminate() }
    for theme in ["light", "dark"] {
      app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-welcome", "-appearance.colorScheme", theme]
      app.launch()
      let email = app.textFields["welcome.email"]
      XCTAssertTrue(email.waitForExistence(timeout: 15))
      email.tap()
      email.typeText("design@example.com")
      let password = app.secureTextFields["welcome.password"]
      password.tap()
      password.typeText("fixture-only-password")
      XCTAssertTrue(app.buttons["welcome.signIn"].isEnabled)
      app.buttons["welcome.change"].tap()
      let address = app.textFields["welcome.address"]
      XCTAssertTrue(address.waitForExistence(timeout: 5))
      XCTAssertEqual(address.value as? String, origin)
      replaceText(in: address, with: second)
      app.buttons["welcome.continue"].tap()
      XCTAssertTrue(email.waitForExistence(timeout: 10))
      XCTAssertEqual(email.value as? String, "design@example.com")
      XCTAssertFalse(app.buttons["welcome.signIn"].isEnabled, "A password must not carry to a different server.")
      capture(app, "native-fields-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testSwipeReplyAndFullEmojiKeepTheTypedDraft() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_CRAFT_CHECK"] == "1" else { throw XCTSkip("Requires local native craft fixtures.") }
    let origin = try loopback(env["BOTROOM_NATIVE_CRAFT_MESSAGES"])
    let bot = try XCTUnwrap(env["BOTROOM_NATIVE_CRAFT_BOT"])
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--conversation-interactions-origin", origin, "--conversation-interactions-bot", bot]
    app.launch()
    defer { app.terminate() }
    let field = app.descendants(matching: .any)["composer.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    let words = "Keep a little room in the day."
    replaceText(in: field, with: words)
    let collection = app.collectionViews["conversation.transcript"]
    let cells = collection.cells.allElementsBoundByIndex
    let cell = try XCTUnwrap(cells.first { $0.textViews["conversation.bot"].exists && $0.isHittable })
    let start = cell.coordinate(withNormalizedOffset: CGVector(dx: 0.16, dy: 0.35))
    let finish = cell.coordinate(withNormalizedOffset: CGVector(dx: 0.99, dy: 0.35))
    start.press(forDuration: 0.05, thenDragTo: finish)
    capture(app, "swipe-result")
    let hierarchy = XCTAttachment(string: app.debugDescription)
    hierarchy.name = "swipe-accessibility"
    hierarchy.lifetime = .keepAlways
    add(hierarchy)
    let cancel = app.buttons["Cancel reply"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, words)
    capture(app, "swipe-reply")
    cancel.tap()
    XCTAssertTrue(cancel.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, words)
    let react = try XCTUnwrap(app.buttons.matching(NSPredicate(format: "label == %@", "React")).allElementsBoundByIndex.first(where: \.isHittable))
    react.tap()
    let more = app.buttons["reaction.more"]
    XCTAssertTrue(more.waitForExistence(timeout: 5))
    more.tap()
    let emoji = app.textFields["reaction.emoji"]
    XCTAssertTrue(emoji.waitForExistence(timeout: 5))
    XCTAssertTrue(app.keyboards.firstMatch.exists)
    capture(app, "full-emoji-keyboard")
    emoji.typeText("🦊")
    XCTAssertTrue(emoji.waitForNonExistence(timeout: 10))
    let reaction = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "🦊,")).firstMatch
    XCTAssertTrue(reaction.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, words)
    capture(app, "full-emoji-confirmed")
    reaction.tap()
    XCTAssertTrue(reaction.waitForNonExistence(timeout: 10))
    replaceText(in: field, with: "")
  }

  private func loopback(_ value: String?) throws -> String {
    let value = try XCTUnwrap(value)
    let url = try XCTUnwrap(URL(string: value))
    return try XCTUnwrap(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? "") ? value : nil,
      "Native craft checks require a loopback fixture.")
  }

  @MainActor private func replaceText(in field: XCUIElement, with text: String) {
    field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
    let count = (field.value as? String ?? "").count
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: count + 2) + text)
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

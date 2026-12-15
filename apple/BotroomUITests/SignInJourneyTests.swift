import XCTest

final class SignInJourneyTests: XCTestCase {
  func testSignInThenSignOut() throws {
    let env = ProcessInfo.processInfo.environment
    let address = try XCTUnwrap(env["BOTROOM_ADDRESS"], "set TEST_RUNNER_BOTROOM_ADDRESS")
    let email = try XCTUnwrap(env["BOTROOM_EMAIL"], "set TEST_RUNNER_BOTROOM_EMAIL")
    let password = try XCTUnwrap(env["BOTROOM_PASSWORD"], "set TEST_RUNNER_BOTROOM_PASSWORD")
    let expectedName = env["BOTROOM_FIRST_NAME"] ?? "Claude"

    let app = XCUIApplication()
    app.launchArguments = ["--reset-state"]
    app.launch()

    let addressField = app.textFields["welcome.address"]
    XCTAssertTrue(addressField.waitForExistence(timeout: 10), "the app did not open on the server address screen")
    XCTAssertFalse(app.textFields["welcome.email"].exists)
    replaceText(in: addressField, with: email)
    app.buttons["welcome.continue"].tap()
    XCTAssertTrue(app.staticTexts["welcome.problem"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["welcome.problem"].label.contains("email address"))
    replaceText(in: addressField, with: address)
    app.buttons["welcome.continue"].tap()
    let emailField = app.textFields["welcome.email"]
    XCTAssertTrue(emailField.waitForExistence(timeout: 20), "the address check did not pass: \(app.staticTexts["welcome.problem"].label)")
    emailField.tap()
    emailField.typeText(email)
    let passwordField = app.secureTextFields["welcome.password"]
    passwordField.tap()
    passwordField.typeText(password)
    app.buttons["welcome.signIn"].tap()

    let accountRow = app.buttons["home.accountRow"]
    XCTAssertTrue(accountRow.waitForExistence(timeout: 20), "sign-in did not finish: \(app.staticTexts["welcome.problem"].label)")
    XCTAssertTrue(accountRow.label.contains(expectedName))
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 10))
    attachScreenshot(app, "home")

    #if os(iOS)
    let firstBot = app.descendants(matching: .any).matching(NSPredicate(
      format: "identifier BEGINSWITH %@ AND identifier != %@",
      "roster.", "roster.empty")).firstMatch
    XCTAssertTrue(firstBot.waitForExistence(timeout: 10))
    firstBot.tap()
    let composer = app.descendants(matching: .any)["composer.field"]
    XCTAssertTrue(composer.waitForExistence(timeout: 10),
                  "tapping a bot did not open its conversation")
    attachScreenshot(app, "conversation")
    let jump = app.buttons["conversation.jumpToLatest"]
    if jump.exists {
      jump.tap()
      XCTAssertTrue(composer.isHittable, "Jump to latest made the conversation unresponsive")
      XCTAssertFalse(jump.exists, "Jump to latest did not reach the bottom")
    }
    app.navigationBars.buttons["Botroom"].tap()
    XCTAssertTrue(accountRow.waitForExistence(timeout: 10))

    #endif

    app.buttons["home.accountRow"].tap()
    let signOut = app.buttons["settings.signOut"]
    XCTAssertTrue(signOut.waitForExistence(timeout: 5))
    attachScreenshot(app, "settings")
    signOut.tap()
    let confirm = app.buttons.matching(NSPredicate(format: "label == %@ AND identifier != %@", "Sign out", "settings.signOut")).firstMatch
    XCTAssertTrue(confirm.waitForExistence(timeout: 5))
    attachScreenshot(app, "confirm-sign-out")
    confirm.tap()

    XCTAssertTrue(app.textFields["welcome.email"].waitForExistence(timeout: 15), "sign-out did not return to the sign-in screen")
    attachScreenshot(app, "signed-out")
  }

  private func attachScreenshot(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

  private func replaceText(in field: XCUIElement, with text: String) {
    field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
    let current = field.value as? String ?? ""
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count + 2) + text)
  }
}

#if os(iOS)
import XCTest

final class FirstLaunchOnboardingUITests: XCTestCase {
  @MainActor func testOutdatedInstallOffersTheAppStore() throws {
    guard let address = ProcessInfo.processInfo.environment["BOTROOM_ONBOARD_UPDATE_ORIGIN"] else {
      throw XCTSkip("Requires a server that needs a newer version of Botroom.")
    }
    continueAfterFailure = false
    let app = XCUIApplication()
    defer { app.terminate() }
    app.launchArguments = ["--reset-state"]
    app.launch()

    let field = app.textFields["welcome.address"]
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    replaceText(in: field, with: address)
    app.buttons["welcome.continue"].tap()
    let email = app.textFields["welcome.email"]
    XCTAssertTrue(email.waitForExistence(timeout: 15))
    signIn(app, emailField: email)
    XCTAssertTrue(app.staticTexts["permission.providers"].waitForExistence(timeout: 10))
    app.buttons["permission.allow"].tap()

    let update = app.descendants(matching: .any)["update.open"]
    XCTAssertTrue(update.waitForExistence(timeout: 15))
    XCTAssertEqual(update.label, "Open App Store")
    XCTAssertTrue(update.isHittable)
    XCTAssertFalse(app.buttons["home.accountRow"].exists)
    capture(app, "08-update")
    try app.performAccessibilityAudit(for: .contrast)
  }

  @MainActor private func signIn(_ app: XCUIApplication, emailField: XCUIElement) {
    emailField.tap()
    emailField.typeText("owner@example.com")
    let passwordField = app.secureTextFields["welcome.password"]
    passwordField.tap()
    passwordField.typeText("correct-horse-battery")
    app.buttons["welcome.signIn"].tap()
    XCTAssertTrue(app.buttons["permission.allow"].waitForExistence(timeout: 20))
  }

  @MainActor func testFirstLaunchServerOnboardingSetupModesAndServerSwitch() throws {
    let env = ProcessInfo.processInfo.environment
    guard let tailscaleOrigin = env["BOTROOM_ONBOARD_TAILSCALE_ORIGIN"],
          let tokenOrigin = env["BOTROOM_ONBOARD_TOKEN_ORIGIN"],
          let signInOrigin = env["BOTROOM_ONBOARD_SIGNIN_ORIGIN"] else {
      throw XCTSkip("Requires local first-launch onboarding fixture origins.")
    }
    continueAfterFailure = false
    let app = XCUIApplication()
    defer { app.terminate() }

    app.launchArguments = ["--reset-state"]
    app.launch()

    let addressField = app.textFields["welcome.address"]
    XCTAssertTrue(addressField.waitForExistence(timeout: 15), "Fresh install must open on the server address screen.")
    XCTAssertFalse(app.textFields["welcome.email"].exists)
    XCTAssertTrue(app.buttons["welcome.scanQR"].exists)
    capture(app, "01-first-launch-address")

    app.buttons["welcome.scanQR"].tap()
    let cancelQR = app.buttons["welcome.qr.cancel"]
    XCTAssertTrue(cancelQR.waitForExistence(timeout: 5))
    capture(app, "02-qr-sheet")
    cancelQR.tap()
    XCTAssertTrue(addressField.waitForExistence(timeout: 5))

    replaceText(in: addressField, with: "http://botroom.example.com")
    app.buttons["welcome.continue"].tap()
    let problem = app.staticTexts["welcome.problem"]
    XCTAssertTrue(problem.waitForExistence(timeout: 5))
    XCTAssertTrue(problem.label.contains("https://"))

    replaceText(in: addressField, with: tailscaleOrigin)
    app.buttons["welcome.continue"].tap()
    XCTAssertTrue(app.buttons["welcome.checkAgain"].waitForExistence(timeout: 15))
    XCTAssertFalse(app.secureTextFields["welcome.setupToken"].exists)
    XCTAssertTrue(app.staticTexts["Open from the owner’s Tailscale account"].exists)
    capture(app, "03-setup-tailscale-blocked")

    app.buttons["welcome.change"].tap()
    XCTAssertTrue(addressField.waitForExistence(timeout: 5))

    replaceText(in: addressField, with: tokenOrigin)
    app.buttons["welcome.continue"].tap()
    XCTAssertTrue(app.buttons["welcome.checkAgain"].waitForExistence(timeout: 15))
    XCTAssertTrue(app.staticTexts["Finish setup in your browser"].exists)
    XCTAssertFalse(app.secureTextFields["welcome.setupToken"].exists)
    XCTAssertFalse(app.buttons["welcome.createAccount"].exists)
    capture(app, "04-setup-browser")

    app.buttons["welcome.change"].tap()
    XCTAssertTrue(addressField.waitForExistence(timeout: 5))

    replaceText(in: addressField, with: signInOrigin)
    app.buttons["welcome.continue"].tap()
    let emailField = app.textFields["welcome.email"]
    XCTAssertTrue(emailField.waitForExistence(timeout: 15))
    XCTAssertTrue(app.buttons["welcome.change"].exists)
    capture(app, "05-sign-in")

    signIn(app, emailField: emailField)
    XCTAssertTrue(app.buttons["permission.decline"].exists)
    XCTAssertFalse(app.buttons["home.accountRow"].exists)
    let providers = app.staticTexts["permission.providers"]
    XCTAssertTrue(providers.waitForExistence(timeout: 10))
    XCTAssertTrue(providers.label.contains("Travel service"))
    capture(app, "06-data-sharing")
    let services = app.descendants(matching: .any).matching(identifier: "permission.services").firstMatch
    XCTAssertTrue(services.waitForExistence(timeout: 10))
    services.tap()
    XCTAssertTrue(app.staticTexts["Travel dates and destinations"].waitForExistence(timeout: 10))
    capture(app, "06-service-recipients")
    services.tap()
    app.buttons["permission.allow"].tap()

    let accountRow = app.buttons["home.accountRow"]
    XCTAssertTrue(accountRow.waitForExistence(timeout: 15))
    accountRow.tap()

    let switchServer = try accountAction("settings.switchServer", in: app)
    capture(app, "06-settings-switch-server")
    switchServer.tap()

    let confirmSwitch = app.buttons.matching(NSPredicate(format: "label == %@ AND identifier != %@", "Switch server", "settings.switchServer")).firstMatch
    XCTAssertTrue(confirmSwitch.waitForExistence(timeout: 5))
    confirmSwitch.tap()

    XCTAssertTrue(addressField.waitForExistence(timeout: 15), "Switch server must return to the server address screen.")
    XCTAssertFalse(app.textFields["welcome.email"].exists)
    capture(app, "07-after-switch-server")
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

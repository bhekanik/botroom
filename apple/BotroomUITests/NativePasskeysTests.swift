#if os(iOS)
import Foundation
import XCTest

final class NativePasskeysTests: XCTestCase {
  private var origin = ""
  private let email = "owner@example.test"
  private let password = "correct horse battery"

  override func setUpWithError() throws {
    guard let value = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_PASSKEY_ORIGIN"] else { throw XCTSkip("Requires web/e2e/fixture-server.mjs with FIXTURE_REALAUTH=1.") }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && url.host == "127.0.0.1")
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testTheSystemSheetSignsTheAppIn() throws {
    for theme in ["light", "dark"] {
      let app = launch(["-appearance.colorScheme", theme])
      atSignIn(app)
      hideKeyboard(app)
      capture(app, "welcome-\(theme)")
      app.buttons["welcome.passkey"].tap()
      let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
      let go = springboard.buttons["Continue"].firstMatch
      if go.waitForExistence(timeout: 10) { go.tap() }
      let sheet = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
      let field = sheet.textFields["Email"].firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 30), sheet.debugDescription)
      field.tap()
      field.typeText(email)
      let secret = sheet.secureTextFields["Password"].firstMatch
      secret.tap()
      secret.typeText(password)
      screen("sheet-sign-in-\(theme)")
      sheet.buttons.matching(NSPredicate(format: "label == 'Sign in'")).firstMatch.tap()
      XCTAssertTrue(sheet.staticTexts["Sign in to the app?"].waitForExistence(timeout: 20), sheet.debugDescription)
      XCTAssertTrue(sheet.staticTexts["The Botroom app is asking to sign in as Sam Rivera."].exists)
      screen("sheet-ask-\(theme)")
      sheet.buttons.matching(NSPredicate(format: "label == 'Sign in'")).firstMatch.tap()
      XCTAssertTrue(app.buttons["permission.allow"].waitForExistence(timeout: 20))
      app.buttons["permission.allow"].tap()
      openDevices(app)
      let here = app.descendants(matching: .any)["settings.devices.iPhone · Botroom app"]
      XCTAssertTrue(here.waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.staticTexts["This device"].exists, app.debugDescription)
      capture(app, "devices-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testCancellingTheSheetSaysNothing() throws {
    let app = launch([])
    atSignIn(app)
    app.buttons["welcome.passkey"].tap()
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let go = springboard.buttons["Continue"].firstMatch
    if go.waitForExistence(timeout: 5) { go.tap() }
    let sheet = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
    XCTAssertTrue(sheet.textFields["Email"].firstMatch.waitForExistence(timeout: 30), sheet.debugDescription)
    let refuse = sheet.buttons["Cancel"].firstMatch
    XCTAssertTrue(refuse.waitForExistence(timeout: 10), sheet.debugDescription)
    refuse.tap()
    XCTAssertTrue(app.buttons["welcome.passkey"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.staticTexts["welcome.problem"].exists)
    app.terminate()
  }

  @MainActor func testAnotherDeviceIsSignedOutFromDevices() throws {
    let other = try signInElsewhere()
    let app = launch(["-appearance.colorScheme", "light", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    atSignIn(app)
    hideKeyboard(app)
    capture(app, "welcome-largest")
    let field = app.textFields["welcome.email"]
    field.tap()
    field.typeText(email)
    let secret = app.secureTextFields["welcome.password"]
    secret.tap()
    secret.typeText(password)
    app.buttons["welcome.signIn"].tap()
    XCTAssertTrue(app.buttons["permission.allow"].waitForExistence(timeout: 20))
    XCTAssertTrue(app.buttons["permission.decline"].exists)
    app.buttons["permission.allow"].tap()
    openDevices(app)
    let signOut = app.descendants(matching: .any)["settings.devices.signOut.Mac · Botroom app"].firstMatch
    scroll(to: signOut, in: app)
    capture(app, "devices-largest")
    signOut.tap()
    let alert = app.alerts["Sign out Mac · Botroom app?"]
    XCTAssertTrue(alert.waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "devices-confirm-largest")
    alert.buttons["Sign out"].tap()
    let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: signOut)
    XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 15), .completed, app.debugDescription)
    XCTAssertEqual(try status(of: other), 401)
    app.terminate()
  }

  @MainActor private func launch(_ extra: [String]) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--reset-state"] + extra
    app.launch()
    return app
  }

  @MainActor private func atSignIn(_ app: XCUIApplication) {
    let change = app.buttons["welcome.change"]
    if change.waitForExistence(timeout: 10) { change.tap() }
    let address = app.textFields["welcome.address"]
    XCTAssertTrue(address.waitForExistence(timeout: 10), app.debugDescription)
    address.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
    let typed = address.value as? String ?? ""
    address.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: typed.count + 2) + origin)
    app.buttons["welcome.continue"].tap()
    XCTAssertTrue(app.buttons["welcome.passkey"].waitForExistence(timeout: 20), app.debugDescription)
  }

  @MainActor private func hideKeyboard(_ app: XCUIApplication) {
    guard app.keyboards.firstMatch.exists else { return }
    let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
    top.press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)), withVelocity: .fast, thenHoldForDuration: 0.1)
    if app.keyboards.firstMatch.exists { app.staticTexts.firstMatch.tap() }
  }

  @MainActor private func openDevices(_ app: XCUIApplication) {
    let account = app.buttons["home.accountRow"]
    XCTAssertTrue(account.waitForExistence(timeout: 30), app.debugDescription)
    account.tap()
    let row = app.descendants(matching: .any)["settings.devices"].firstMatch
    XCTAssertTrue(app.navigationBars.firstMatch.waitForExistence(timeout: 10))
    scroll(to: row, in: app)
    XCTAssertTrue(row.waitForExistence(timeout: 10), app.debugDescription)
    row.tap()
    XCTAssertTrue(app.navigationBars["Devices"].waitForExistence(timeout: 10))
  }

  @MainActor private func scroll(to element: XCUIElement, in app: XCUIApplication) {
    for _ in 0..<20 where !(element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 30) {
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.6))
      start.press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.2)), withVelocity: .fast, thenHoldForDuration: 0.1)
    }
  }

  private func signInElsewhere() throws -> String {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/api/auth/sign-in/email")))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue("Botroom/1.0 (Mac; macOS 27.0)", forHTTPHeaderField: "User-Agent")
    request.httpBody = try JSONEncoder().encode(["email": email, "password": password])
    let reply = try call(request)
    XCTAssertEqual(reply.status, 200)
    let cookie = try XCTUnwrap(reply.headers["Set-Cookie"] as? String)
    return try XCTUnwrap(cookie.split(separator: ";").first.map(String.init))
  }

  private func status(of cookie: String) throws -> Int {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/api/v1/account/sessions")))
    request.setValue(cookie, forHTTPHeaderField: "Cookie")
    return try call(request).status
  }

  private func call(_ request: URLRequest) throws -> (status: Int, headers: [AnyHashable: Any]) {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpShouldSetCookies = false
    let done = expectation(description: "reply")
    var result: (Int, [AnyHashable: Any]) = (0, [:])
    URLSession(configuration: configuration).dataTask(with: request) { _, response, _ in
      let http = response as? HTTPURLResponse
      result = (http?.statusCode ?? 0, http?.allHeaderFields ?? [:])
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: 15)
    return result
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

  @MainActor private func screen(_ name: String) {
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

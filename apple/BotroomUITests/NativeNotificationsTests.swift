import Foundation
import XCTest

final class NativeNotificationsTests: XCTestCase {
  @MainActor func testARowMutesAndTheInvitationFollowsASend() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_NOTIFICATIONS_CHECK"] == "1" else { throw XCTSkip("Requires the disposable notifications fixture.") }
    let origin = try XCTUnwrap(env["BOTROOM_NATIVE_NOTIFICATIONS_ORIGIN"])
    let url = try XCTUnwrap(URL(string: origin))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    continueAfterFailure = false
    let app = XCUIApplication()
    defer { app.terminate() }

    for theme in ["light", "dark"] {
      app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                             "-appearance.colorScheme", theme, "-AppleKeyboardUIMode", "3"]
      app.launch()
      #if os(macOS)
      app.typeKey("0", modifierFlags: .command)
      #endif
      XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 15))

      let investBot = row(app, "InvestBot")
      XCTAssertTrue(investBot.waitForExistence(timeout: 10))
      XCTAssertFalse(spoken(investBot).contains("Notifications muted"))
      mute(investBot, app: app)
      waitForSpoken(investBot, muted: true)
      capture(app, "row-muted-\(theme)")
      choose("Unmute notifications", on: investBot, app: app)
      waitForSpoken(investBot, muted: false)

      press(row(app, "DevBot"))
      let composer = app.descendants(matching: .any)["composer.field"]
      XCTAssertTrue(composer.waitForExistence(timeout: 10))
      let invitation = app.descendants(matching: .any)["notifications.priming"]
      XCTAssertFalse(invitation.exists, "The invitation waits for a send.")
      press(composer)
      composer.typeText("Hello from the notifications check.")
      press(app.descendants(matching: .any)["composer.send"])
      XCTAssertTrue(invitation.waitForExistence(timeout: 15), "The server admitted a send, so the invitation appears.")
      capture(app, "invitation-\(theme)")
      app.terminate()
    }
  }

  #if os(iOS)
  @MainActor func testANotificationShowsTheBotsFaceAsItsSender() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_FACE_CHECK"] == "1", let origin = env["BOTROOM_NATIVE_NOTIFICATIONS_ORIGIN"] else {
      throw XCTSkip("Requires the disposable notifications fixture.")
    }
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", "light",
                           "--native-face-notification-check", "DevBot"]
    app.launch()
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 15))

    press(row(app, "DevBot"))
    let composer = app.descendants(matching: .any)["composer.field"]
    XCTAssertTrue(composer.waitForExistence(timeout: 10))
    press(composer)
    composer.typeText("Hello from the face check.")
    press(app.descendants(matching: .any)["composer.send"])
    let turnOn = app.buttons["Turn on"]
    XCTAssertTrue(turnOn.waitForExistence(timeout: 15))
    turnOn.tap()
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let allow = springboard.alerts.buttons["Allow"]
    XCTAssertTrue(allow.waitForExistence(timeout: 40), springboard.debugDescription)
    allow.tap()
    XCTAssertTrue(turnOn.waitForNonExistence(timeout: 10))

    XCUIDevice.shared.press(.home)
    let banner = springboard.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Needs you'")).firstMatch
    XCTAssertTrue(banner.waitForExistence(timeout: 30), springboard.debugDescription)
    sleep(2)
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = "push-with-face"
    attachment.lifetime = .keepAlways
    add(attachment)
  }
  @MainActor func testTappingANotificationOpensItsBot() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_TAP_CHECK"] == "1", let origin = env["BOTROOM_NATIVE_NOTIFICATIONS_ORIGIN"] else {
      throw XCTSkip("Requires the disposable conversation fixture.")
    }
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", "light"]
    app.launch()
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 15))
    press(row(app, "Planner"))
    let composer = app.descendants(matching: .any)["composer.field"]
    XCTAssertTrue(composer.waitForExistence(timeout: 10))
    press(composer)
    composer.typeText("Hello from the tap check.")
    press(app.descendants(matching: .any)["composer.send"])
    let turnOn = app.buttons["Turn on"]
    XCTAssertTrue(turnOn.waitForExistence(timeout: 15))
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let allow = springboard.buttons["Allow"]
    app.descendants(matching: .any)["conversation.transcript"].firstMatch.swipeDown(velocity: .fast)
    for _ in 0..<3 where turnOn.exists {
      turnOn.tap()
      if allow.waitForExistence(timeout: 20) { allow.tap() }
      _ = turnOn.waitForNonExistence(timeout: 10)
    }
    XCTAssertFalse(turnOn.exists, springboard.debugDescription)
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 10))

    XCUIDevice.shared.press(.home)
    let banner = springboard.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Needs you'")).firstMatch
    XCTAssertTrue(banner.waitForExistence(timeout: 60), springboard.debugDescription)
    banner.tap()
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15), "The app must stay open after the tap.")
    XCTAssertTrue(app.buttons["conversation.header"].waitForExistence(timeout: 15), app.debugDescription)
    sleep(3)
    XCTAssertEqual(app.state, .runningForeground)
  }
  #endif

  @MainActor private func mute(_ row: XCUIElement, app: XCUIApplication) {
    #if os(iOS)
    row.swipeLeft()
    let choice = app.buttons["Mute notifications"]
    XCTAssertTrue(choice.waitForExistence(timeout: 5), app.debugDescription)
    choice.tap()
    #else
    choose("Mute notifications", on: row, app: app)
    #endif
  }

  @MainActor private func row(_ app: XCUIApplication, _ name: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: "roster.\(name)").firstMatch
  }

  @MainActor private func choose(_ item: String, on row: XCUIElement, app: XCUIApplication) {
    #if os(macOS)
    row.rightClick()
    let choice = app.menuItems[item]
    #else
    row.press(forDuration: 1)
    let choice = app.buttons[item]
    #endif
    XCTAssertTrue(choice.waitForExistence(timeout: 5), app.debugDescription)
    press(choice)
  }

  @MainActor private func press(_ element: XCUIElement) {
    #if os(macOS)
    element.click()
    #else
    element.tap()
    #endif
  }

  @MainActor private func spoken(_ element: XCUIElement) -> String {
    element.label.isEmpty ? element.value as? String ?? "" : element.label
  }

  @MainActor private func waitForSpoken(_ row: XCUIElement, muted: Bool) {
    let end = Date.now.addingTimeInterval(5)
    while Date.now < end, spoken(row).contains("Notifications muted") != muted {
      RunLoop.current.run(until: .now.addingTimeInterval(0.2))
    }
    XCTAssertEqual(spoken(row).contains("Notifications muted"), muted, spoken(row))
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}

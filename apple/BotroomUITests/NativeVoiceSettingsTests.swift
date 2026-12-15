import Foundation
import XCTest

final class NativeVoiceSettingsTests: XCTestCase {
  @MainActor func testReadingSpeedSavesAndSurvivesReturningToSettings() async throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_VOICE_CHECK"] == "1" else { throw XCTSkip("Requires the disposable Voice fixture.") }
    let origin = try XCTUnwrap(env["BOTROOM_NATIVE_VOICE_ORIGIN"])
    let url = try XCTUnwrap(URL(string: origin))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.settingscheck")
    continueAfterFailure = false
    defer { app.terminate() }
    let initialSpeed = try await Self.speed(at: url)
    XCTAssertEqual(initialSpeed, 1, "Start from a fresh disposable fixture.")

    for theme in ["light", "dark"] {
      app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                             "-appearance.colorScheme", theme, "-AppleKeyboardUIMode", "3"]
      app.launch()
      #if os(macOS)
      app.typeKey("0", modifierFlags: .command)
      #endif
      XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 15))
      #if os(macOS)
      app.typeKey("1", modifierFlags: .command)
      #else
      let bot = app.descendants(matching: .any).matching(NSPredicate(
        format: "identifier BEGINSWITH %@ AND identifier != %@",
        "roster.", "roster.empty")).firstMatch
      press(bot)
      #endif
      let composer = app.descendants(matching: .any)["composer.field"]
      XCTAssertTrue(composer.waitForExistence(timeout: 10))
      press(composer)
      let words = "Keep these words while I choose a voice."
      composer.typeText(words)
      XCTAssertEqual(composer.value as? String, words)
      #if os(iOS)
      app.navigationBars.buttons["Botroom"].tap()
      #endif
      openSettings(app)
      let tools = app.descendants(matching: .any).matching(identifier: "settings.tools").firstMatch
      XCTAssertTrue(tools.waitForExistence(timeout: 10))
      press(tools)
      let entry = app.descendants(matching: .any).matching(identifier: "settings.voice").firstMatch
      XCTAssertTrue(entry.waitForExistence(timeout: 10))
      press(entry)
      let picker = app.descendants(matching: .any).matching(identifier: "settings.voice.speed").firstMatch
      XCTAssertTrue(picker.waitForExistence(timeout: 15))
      XCTAssertTrue(picker.isEnabled)
      capture(app, "voice-settings-\(theme)")
      chooseSpeed("1.25×", picker: picker, app: app)
      try await Self.waitForSpeed(1.25, at: url)
      XCTAssertTrue(picker.waitForExistence(timeout: 10))

      closeSettings(app)
      openSettings(app)
      if !picker.exists {
        if !entry.exists { press(tools) }
        XCTAssertTrue(entry.waitForExistence(timeout: 10))
        press(entry)
      }
      XCTAssertTrue(picker.waitForExistence(timeout: 10))
      XCTAssertTrue(picker.isEnabled)
      XCTAssertTrue("\(picker.label) \(picker.value as? String ?? "")".contains("1.25"), app.debugDescription)
      capture(app, "voice-settings-reopened-\(theme)")
      chooseSpeed("1×", picker: picker, app: app)
      try await Self.waitForSpeed(1, at: url)
      closeSettings(app)
      #if os(macOS)
      app.typeKey("0", modifierFlags: .command)
      #else
      press(bot)
      #endif
      XCTAssertTrue(composer.waitForExistence(timeout: 10))
      XCTAssertEqual(composer.value as? String, words)
      capture(app, "voice-settings-retained-draft-\(theme)")
      app.terminate()
    }
  }

  @MainActor private func openSettings(_ app: XCUIApplication) {
    #if os(macOS)
    app.typeKey(",", modifierFlags: .command)
    #else
    app.buttons["home.accountRow"].tap()
    #endif
  }

  @MainActor private func closeSettings(_ app: XCUIApplication) {
    #if os(macOS)
    app.typeKey("w", modifierFlags: .command)
    #else
    let done = app.buttons["Done"].firstMatch
    if !done.waitForExistence(timeout: 2) { app.navigationBars.buttons["BackButton"].firstMatch.tap() }
    XCTAssertTrue(done.waitForExistence(timeout: 5), app.debugDescription)
    done.tap()
    #endif
  }

  @MainActor private func chooseSpeed(_ speed: String, picker: XCUIElement, app: XCUIApplication) {
    press(picker)
    #if os(macOS)
    let choice = app.menuItems[speed]
    #else
    let choice = app.buttons[speed]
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

  private static func speed(at origin: URL) async throws -> Double {
    let (data, _) = try await URLSession.shared.data(from: origin.appending(path: "api/v1/voice"))
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    let value = try XCTUnwrap(body["data"] as? [String: Any])
    return try XCTUnwrap(value["speed"] as? Double)
  }

  private static func waitForSpeed(_ expected: Double, at origin: URL) async throws {
    let end = ContinuousClock.now.advanced(by: .seconds(10))
    while ContinuousClock.now < end {
      if try await Self.speed(at: origin) == expected { return }
      try await Task.sleep(for: .milliseconds(100))
    }
    XCTFail("The service did not confirm reading speed \(expected).")
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}

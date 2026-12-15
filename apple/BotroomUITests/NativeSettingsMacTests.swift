#if os(macOS)
import AppKit
import XCTest

final class NativeSettingsMacTests: XCTestCase {
  @MainActor func testSettingsLinksEnableAndReturnToTheDraft() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_SETTINGS_MAC_CHECK"] == "1" else { throw XCTSkip("Requires the isolated native Settings fixture.") }
    let origin = try XCTUnwrap(env["BOTROOM_SETTINGS_ORIGIN"])
    let url = try XCTUnwrap(URL(string: origin))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.craftcheck")
    defer { app.terminate() }
    for theme in ["light", "dark"] {
      app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                             "--conversation-unread-window", "-AppleKeyboardUIMode", "3", "-appearance.colorScheme", theme]
      app.launch()
      app.activate()
      app.typeKey("0", modifierFlags: .command)
      XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 15))
      app.typeKey("1", modifierFlags: .command)
      let field = app.descendants(matching: .any)["composer.field"]
      XCTAssertTrue(field.waitForExistence(timeout: 15))
      field.click()
      app.typeText("Keep these words while I check Settings.")
      XCTAssertEqual(field.value as? String, "Keep these words while I check Settings.")

      app.typeKey(",", modifierFlags: .command)
      let settings = app.windows["com_apple_SwiftUI_Settings_window"]
      XCTAssertTrue(settings.waitForExistence(timeout: 10), app.debugDescription)
      app.activate()
      let running = try XCTUnwrap(NSWorkspace.shared.frontmostApplication)
      XCTAssertEqual(running.bundleIdentifier, "xyz.planetaryescape.botroom.craftcheck")
      let bundleURL = try XCTUnwrap(running.bundleURL)
      let bundle = try XCTUnwrap(Bundle(url: bundleURL))
      let notes = try bundle.url(forResource: "WhatsNew", withExtension: "txt").map {
        try String(contentsOf: $0, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
      }

      let controls = settings.descendants(matching: .any)
      let appearance = ["settings.appearance", "settings.accent", "settings.conversationTextSize",
                        "settings.haptics", "settings.reduceMotion", "settings.nerdView"]
      select("Appearance", in: settings)
      for id in appearance {
        XCTAssertTrue(controls[id].wait(for: \.isHittable, toEqual: true, timeout: 10), id)
      }
      capture(settings, "mac-settings-appearance-\(theme)")
      for (tab, id) in [("Notifications", "notifications.calls"), ("Models", "settings.providers.chatgpt"), ("Safety", "safety.review")] {
        select(tab, in: settings)
        XCTAssertTrue(controls[id].wait(for: \.isHittable, toEqual: true, timeout: 10), id)
      }

      select("General", in: settings)
      XCTAssertTrue(controls["settings.passkeys"].waitForExistence(timeout: 10))
      capture(settings, "mac-settings-entry-\(theme)")
      for id in appearance + ["settings.notifications", "settings.models", "settings.safety"] {
        XCTAssertFalse(controls[id].exists, "General repeats \(id)")
      }
      settings.scroll(byDeltaX: 0, deltaY: -2000)
      let acknowledgement = controls["settings.acknowledgements"]
      XCTAssertTrue(acknowledgement.wait(for: \.isHittable, toEqual: true, timeout: 5))
      XCTAssertTrue(acknowledgement.isEnabled)
      let whatsNew = controls["settings.whatsNew"]
      if let notes, !notes.isEmpty {
        XCTAssertTrue(whatsNew.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(whatsNew.isEnabled)
      } else {
        XCTAssertFalse(whatsNew.exists)
      }
      acknowledgement.click()
      XCTAssertTrue(settings.staticTexts["Geist and Geist Mono"].waitForExistence(timeout: 5))
      let back = settings.buttons["settings.back"]
      XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
      XCTAssertFalse(settings.toolbars.buttons["settings.back"].exists)
      XCTAssertEqual(back.label, "Back")
      back.click()
      XCTAssertTrue(controls["settings.passkeys"].waitForExistence(timeout: 5))
      XCTAssertTrue(back.waitForNonExistence(timeout: 5))

      settings.scroll(byDeltaX: 0, deltaY: 2000)
      let about = controls["settings.aboutYou"]
      XCTAssertTrue(about.wait(for: \.isHittable, toEqual: true, timeout: 5))
      about.click()
      XCTAssertTrue(controls["settings.aboutYou.enabled"].waitForExistence(timeout: 5))
      app.typeKey("[", modifierFlags: .command)
      XCTAssertTrue(about.wait(for: \.isHittable, toEqual: true, timeout: 5))
      XCTAssertTrue(back.waitForNonExistence(timeout: 5))
      let tools = controls["settings.tools"]
      for _ in 0..<5 where !tools.isHittable {
        settings.scroll(byDeltaX: 0, deltaY: -200)
      }
      XCTAssertTrue(tools.wait(for: \.isHittable, toEqual: true, timeout: 5))
      tools.click()
      let apps = controls["settings.tools.apps"]
      XCTAssertTrue(apps.wait(for: \.isHittable, toEqual: true, timeout: 5))
      apps.click()
      XCTAssertTrue(controls["settings.apps.search"].waitForExistence(timeout: 5))
      XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
      back.click()
      XCTAssertTrue(apps.wait(for: \.isHittable, toEqual: true, timeout: 5))
      app.typeKey("[", modifierFlags: .command)
      XCTAssertTrue(tools.wait(for: \.isHittable, toEqual: true, timeout: 5))
      XCTAssertTrue(back.waitForNonExistence(timeout: 5))

      select("Models", in: settings)
      let provider = controls["settings.providers.openrouter"]
      XCTAssertTrue(provider.wait(for: \.isHittable, toEqual: true, timeout: 5))
      provider.click()
      XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
      back.click()
      XCTAssertTrue(provider.wait(for: \.isHittable, toEqual: true, timeout: 5))
      XCTAssertTrue(back.waitForNonExistence(timeout: 5))
      app.typeKey("w", modifierFlags: .command)
      XCTAssertTrue(settings.waitForNonExistence(timeout: 5))
      app.typeKey("0", modifierFlags: .command)
      XCTAssertEqual(field.value as? String, "Keep these words while I check Settings.")
      app.terminate()
    }
  }

  @MainActor private func select(_ name: String, in settings: XCUIElement) {
    let tab = settings.toolbars.buttons[name]
    XCTAssertTrue(tab.wait(for: \.isHittable, toEqual: true, timeout: 5), name)
    tab.click()
  }

  @MainActor private func capture(_ window: XCUIElement, _ name: String) {
    let attachment = XCTAttachment(screenshot: window.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

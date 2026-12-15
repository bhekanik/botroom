#if os(macOS)
import AppKit
import XCTest

final class ConversationModelMacTests: XCTestCase {
  @MainActor func testOverrideOpensThePickerKeepsTheDraftAndDefaultHasNoChip() async throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_MODEL_MAC_CHECK"] == "1" else { throw XCTSkip("Requires the isolated conversation-model fixture.") }
    let origin = try XCTUnwrap(env["BOTROOM_MODEL_ORIGIN"])
    let url = try XCTUnwrap(URL(string: origin))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    continueAfterFailure = false
    _ = NSApplication.shared
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.modelcheck")
    defer { app.terminate() }
    for theme in ["light", "dark"] {
      app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                             "--conversation-unread-window", "-appearance.colorScheme", theme]
      app.launch()
      app.typeKey("0", modifierFlags: .command)
      XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 15))
      requireForeground()
      app.typeKey("1", modifierFlags: .command)
      let model = app.buttons["composer.modelOverride"]
      XCTAssertTrue(model.waitForExistence(timeout: 15))
      XCTAssertEqual(model.label, "Claude Sonnet 4.5, model for this conversation")
      let starter = app.buttons["Start: Keep the week manageable"]
      XCTAssertTrue(starter.waitForExistence(timeout: 15))
      XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "conversation.starter.")).count, 3)
      starter.click()
      starter.click()
      app.typeText(" Leave Friday free.")
      let field = app.descendants(matching: .any)["composer.field"]
      let draft = "Start on your job: Keep the week manageable. Leave Friday free."
      XCTAssertEqual(field.value as? String, draft)
      XCTAssertTrue(app.buttons["composer.send"].isEnabled, "The no-send check needs an enabled sender.")
      model.click()
      let useDefault = app.buttons["models.option.special"]
      XCTAssertTrue(useDefault.waitForExistence(timeout: 10))
      capture(app, "mac-model-picker-\(theme)")
      requireForeground()
      app.typeKey(.return, modifierFlags: [])
      try await Task.sleep(for: .milliseconds(700))
      try await requireNoMessagePosts(url)
      XCTAssertEqual(field.value as? String, draft)
      app.typeKey(.escape, modifierFlags: [])
      let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: useDefault)
      XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 5), .completed)
      app.typeText(" No rush.")
      waitForDraft(field, text: draft + " No rush.")
      capture(app, "mac-model-draft-\(theme)")
      app.typeKey("2", modifierFlags: .command)
      let generic = app.buttons["Create a teammate"]
      XCTAssertTrue(generic.waitForExistence(timeout: 10))
      XCTAssertFalse(model.exists)
      generic.click()
      app.typeText("weekly reading")
      XCTAssertEqual(field.value as? String, "Create a specialist bot to help you with weekly reading")
      app.typeKey("1", modifierFlags: .command)
      XCTAssertTrue(model.waitForExistence(timeout: 10))
      waitForDraft(field, text: draft + " No rush.")
      app.terminate()
    }
  }

  @MainActor private func waitForDraft(_ field: XCUIElement, text: String) {
    let expected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      field.value as? String == text
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [expected], timeout: 5), .completed)
  }

  @MainActor private func requireNoMessagePosts(_ origin: URL) async throws {
    var request = URLRequest(url: origin.appendingPathComponent("__check/message-posts"))
    request.setValue("botroom.session_token=design-only", forHTTPHeaderField: "Cookie")
    let (data, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    struct Envelope: Decodable { struct Body: Decodable { let count: Int }; let data: Body }
    XCTAssertEqual(try JSONDecoder().decode(Envelope.self, from: data).data.count, 0)
  }

  @MainActor private func requireForeground() {
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.bundleIdentifier, "xyz.planetaryescape.botroom.modelcheck")
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

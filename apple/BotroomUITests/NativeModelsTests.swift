#if os(iOS)
import Foundation
import XCTest

final class NativeModelsTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_MODELS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_MODELS_ORIGIN"] else {
      throw XCTSkip("Requires the disposable models fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testChoicesSaveUndoAndSurviveRelaunchWithTheDraft() async throws {
    for theme in ["light", "dark"] {
      try await Self.reset(at: origin)
      let app = launch(theme)
      let bot = element("roster.ButlerBot", in: app)
      XCTAssertTrue(bot.waitForExistence(timeout: 20))
      bot.tap()
      let field = element("composer.field", in: app)
      XCTAssertTrue(field.waitForExistence(timeout: 10))
      field.tap()
      field.typeText("Keep these words.")
      back(app)

      openModels(app)
      capture(app, "models-top-\(theme)")
      app.buttons["settings.models.newBot"].tap()
      XCTAssertTrue(app.navigationBars["New bots"].waitForExistence(timeout: 5))
      capture(app, "models-picker-\(theme)")
      app.buttons["models.option.openai/gpt-5.5-mini"].tap()
      let undo = app.buttons["settings.models.undo"]
      XCTAssertTrue(undo.waitForExistence(timeout: 10), app.debugDescription)
      expect(app.buttons["settings.models.newBot"], label: "GPT-5.5 mini")
      capture(app, "models-changed-\(theme)")
      undo.tap()
      expect(app.buttons["settings.models.newBot"], label: "Built-in default")
      app.buttons["settings.models.newBot"].tap()
      app.buttons["models.option.openai/gpt-5.5"].firstMatch.tap()
      expect(app.buttons["settings.models.newBot"], label: "GPT-5.5")

      reach(app.buttons["settings.models.addFallback"], in: app).tap()
      app.buttons["models.option.openrouter/anthropic/claude-sonnet-5.5"].tap()
      _ = reach(app.buttons["settings.models.fallback.0"], in: app)
      capture(app, "models-fallback-\(theme)")
      back(app)
      app.buttons["Done"].firstMatch.tap()
      bot.tap()
      XCTAssertTrue(field.waitForExistence(timeout: 10))
      XCTAssertEqual(field.value as? String, "Keep these words.")
      app.terminate()

      let again = launch(theme)
      openModels(again)
      expect(again.buttons["settings.models.newBot"], label: "GPT-5.5")
      _ = reach(again.buttons["settings.models.fallback.0"], in: again)
      let names = try await Self.posts(at: origin).compactMap { $0["path"] as? String }.filter { !$0.contains("interactions") }
      XCTAssertEqual(names, ["/api/v1/model-settings/new_bot", "/api/v1/model-settings/new_bot/undo", "/api/v1/model-settings/new_bot",
                             "/api/v1/model-fallback"])
      again.terminate()
    }
  }

  @MainActor func testOneConversationChangesItsModelAndKeepsTheDraft() async throws {
    for theme in ["light", "dark"] {
      try await Self.reset(at: origin)
      let app = launch(theme)
      element("roster.ButlerBot", in: app).tap()
      let field = element("composer.field", in: app)
      XCTAssertTrue(field.waitForExistence(timeout: 20))
      field.tap()
      field.typeText("Keep these words.")
      let chip = app.buttons["composer.modelOverride"]
      XCTAssertTrue(chip.waitForExistence(timeout: 10))
      chip.tap()
      XCTAssertTrue(app.navigationBars["Model for this chat"].waitForExistence(timeout: 10))
      let special = app.buttons["models.option.special"]
      XCTAssertTrue(special.waitForExistence(timeout: 10))
      capture(app, "chat-picker-\(theme)")
      special.tap()
      XCTAssertTrue(chip.waitForNonExistence(timeout: 10))
      XCTAssertEqual(field.value as? String, "Keep these words.")
      element("composer.attach", in: app).tap()
      let choose = app.buttons["Model for this chat…"].firstMatch
      XCTAssertTrue(choose.waitForExistence(timeout: 5), app.debugDescription)
      capture(app, "chat-menu-\(theme)")
      choose.tap()
      let sonnet = app.buttons["models.option.openrouter/anthropic/claude-sonnet-5.5"]
      XCTAssertTrue(sonnet.waitForExistence(timeout: 10))
      sonnet.tap()
      expect(chip, label: "Claude Sonnet 5.5")
      XCTAssertEqual(field.value as? String, "Keep these words.")
      capture(app, "chat-chip-\(theme)")
      app.terminate()
      let again = launch(theme)
      element("roster.ButlerBot", in: again).tap()
      expect(again.buttons["composer.modelOverride"], label: "Claude Sonnet 5.5")
      again.terminate()
    }
  }

  @MainActor func testALostReplyReadsBackAndAMemberSeesTheOwnerRule() async throws {
    try await Self.reset(at: origin, loseReply: true)
    let app = launch("light")
    openModels(app)
    reach(app.buttons["settings.models.dream"], in: app).tap()
    app.buttons["models.option.openai/gpt-5.5"].firstMatch.tap()
    expect(app.buttons["settings.models.dream"], label: "GPT-5.5")
    XCTAssertFalse(app.buttons["settings.models.retry"].exists)
    let sent = try await Self.posts(at: origin).filter { ($0["path"] as? String)?.contains("background-models") == true }
    XCTAssertEqual(sent.count, 1)
    app.terminate()

    try await Self.reset(at: origin, owner: false)
    let member = launch("light")
    openModels(member)
    XCTAssertTrue(member.staticTexts["Only the workspace owner can change the new-bot model."].waitForExistence(timeout: 10))
    XCTAssertFalse(member.buttons["settings.models.newBot"].exists)
    capture(member, "models-member")
  }

  @MainActor func testLargestTextKeepsEveryControlReachable() async throws {
    try await Self.reset(at: origin)
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openModels(app)
    capture(app, "models-ax")
    app.buttons["settings.models.newBot"].tap()
    XCTAssertTrue(app.buttons["models.option.special"].waitForExistence(timeout: 5))
    capture(app, "models-picker-ax")
    back(app)
    _ = reach(app.buttons["settings.models.addFallback"], in: app)
    capture(app, "models-fallback-ax")
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func openModels(_ app: XCUIApplication) {
    let account = app.buttons["home.accountRow"]
    XCTAssertTrue(account.waitForExistence(timeout: 20))
    account.tap()
    reach(element("settings.models", in: app), in: app).tap()
    XCTAssertTrue(app.navigationBars["Models"].waitForExistence(timeout: 10))
    _ = reach(app.descendants(matching: .any).matching(identifier: "settings.models.newBot").firstMatch, in: app)
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    _ = found.waitForExistence(timeout: 20)
    return found
  }

  @MainActor private func reach(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    for _ in 0..<12 where !(element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 40) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(element.exists && element.isHittable, app.debugDescription)
    return element
  }

  @MainActor private func expect(_ element: XCUIElement, label: String) {
    let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label ENDSWITH %@ OR label BEGINSWITH %@", label, label + ","), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 10), .completed, element.exists ? element.label : "missing")
  }

  @MainActor private func back(_ app: XCUIApplication) {
    let button = app.navigationBars.buttons.matching(identifier: "BackButton").firstMatch
    if button.waitForExistence(timeout: 5) { button.tap() } else { app.navigationBars.buttons.firstMatch.tap() }
  }

  private static func reset(at origin: String, owner: Bool = true, loseReply: Bool = false) async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__reset")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["owner": owner, "loseReply": loseReply])
    _ = try await URLSession.shared.data(for: request)
  }

  private static func posts(at origin: String) async throws -> [[String: Any]] {
    let (data, _) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: origin + "/__posts")))
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    return try XCTUnwrap(body["data"] as? [[String: Any]])
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

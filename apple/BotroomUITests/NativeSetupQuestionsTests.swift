#if os(iOS)
import Foundation
import XCTest

final class NativeSetupQuestionsTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_SETUP_CHECK"] == "1", let value = env["BOTROOM_NATIVE_SETUP_ORIGIN"] else { throw XCTSkip("Requires web/e2e/fixture-server.mjs.") }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testANewBotAsksItsSetupQuestionsAndTheProfileResumesThem() async throws {
    for theme in ["light", "dark"] {
      let name = "Setup \(theme) \(UUID().uuidString.prefix(4).lowercased())"
      try await Self.makeBot(origin, name)
      let app = launch(theme)
      openBot(name, in: app)
      let card = element("card.setup", in: app)
      XCTAssertTrue(card.exists, app.debugDescription)
      XCTAssertTrue(app.staticTexts["What should \(name) focus on first?"].exists, app.debugDescription)
      capture(app, "setup-question-\(theme)")

      button("card.setup.continue", in: app).tap()
      XCTAssertTrue(app.staticTexts["Choose a suggestion or write an answer."].waitForExistence(timeout: 5), app.debugDescription)
      button("card.option.A", in: app).tap()
      button("card.setup.continue", in: app).tap()
      XCTAssertTrue(app.staticTexts["What would a useful result look like?"].waitForExistence(timeout: 15), app.debugDescription)
      button("card.disclosure", in: app).tap()
      XCTAssertTrue(element("card.setup.skip", in: app).exists)
      capture(app, "setup-second-\(theme)")

      button("card.setup.skip", in: app).tap()
      XCTAssertTrue(element("card.setup", in: app, timeout: 1).waitForNonExistence(timeout: 15), app.debugDescription)

      app.buttons["conversation.header"].tap()
      let row = button("profile.setup", in: app)
      XCTAssertTrue(row.label.contains("Finish setting up \(name)") && row.label.contains("Setup is paused"), row.label)
      capture(app, "setup-profile-\(theme)")
      row.tap()
      XCTAssertTrue(app.buttons["profile.close"].waitForNonExistence(timeout: 10))
      XCTAssertTrue(app.staticTexts["What would a useful result look like?"].waitForExistence(timeout: 15), app.debugDescription)

      button("card.setup.skipQuestion", in: app).tap()
      XCTAssertTrue(app.staticTexts["Any preferences or boundaries I should remember?"].waitForExistence(timeout: 15), app.debugDescription)
      button("card.setup.back", in: app).tap()
      XCTAssertTrue(app.staticTexts["What would a useful result look like?"].waitForExistence(timeout: 15), app.debugDescription)
      button("card.setup.skipQuestion", in: app).tap()
      button("card.setup.skipQuestion", in: app).tap()
      XCTAssertTrue(app.staticTexts["Save this job brief?"].waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.staticTexts["Set up \(name) · Review"].exists)
      capture(app, "setup-review-\(theme)")
      button("card.setup.save", in: app).tap()
      XCTAssertTrue(element("card.setup", in: app, timeout: 1).waitForNonExistence(timeout: 15), app.debugDescription)
      app.buttons["conversation.header"].tap()
      XCTAssertTrue(app.buttons["profile.close"].waitForExistence(timeout: 10))
      XCTAssertFalse(element("profile.setup", in: app, timeout: 3).exists, "A saved setup leaves the profile.")
      app.terminate()
    }
  }

  @MainActor func testTheSetupCardAtTheLargestTextSize() async throws {
    let name = "Setup large \(UUID().uuidString.prefix(4).lowercased())"
    try await Self.makeBot(origin, name)
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openBot(name, in: app)
    XCTAssertTrue(element("card.setup", in: app).exists, app.debugDescription)
    capture(app, "setup-question-large")
    scroll(to: button("card.setup.continue", in: app, hit: false), in: app)
    capture(app, "setup-buttons-large")
    button("card.setup.skip", in: app).tap()
    XCTAssertTrue(element("card.setup", in: app, timeout: 1).waitForNonExistence(timeout: 15))
    app.buttons["conversation.header"].tap()
    let row = button("profile.setup", in: app)
    scroll(to: row, in: app)
    capture(app, "setup-profile-large")
  }

  private static func makeBot(_ origin: String, _ name: String) async throws {
    let workspace = try await get(origin, "/api/v1/workspace?transcript=none")
    let first = try XCTUnwrap((workspace["bots"] as? [[String: Any]])?.first)
    let provider = try XCTUnwrap(first["provider"] as? String), model = try XCTUnwrap(first["model"] as? String)
    let made = try await post(origin, "/api/v1/bots", ["name": name, "provider": provider, "model": model])
    let botId = try XCTUnwrap(made["id"] as? String)
    _ = try await post(origin, "/api/v1/desks", ["botId": botId, "operationId": UUID().uuidString.lowercased()])
  }

  private static func post(_ origin: String, _ path: String, _ body: [String: Any]) async throws -> [String: Any] {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + path)))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue("botroom.session_token=fixture", forHTTPHeaderField: "Cookie")
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (data, reply) = try await URLSession.shared.data(for: request)
    let status = (reply as? HTTPURLResponse)?.statusCode ?? 0
    XCTAssertTrue((200..<300).contains(status), "\(path): \(status) \(String(decoding: data, as: UTF8.self))")
    return try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["data"] as? [String: Any])
  }

  private static func get(_ origin: String, _ path: String) async throws -> [String: Any] {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + path)))
    request.setValue("botroom.session_token=fixture", forHTTPHeaderField: "Cookie")
    let (data, _) = try await URLSession.shared.data(for: request)
    return try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["data"] as? [String: Any])
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func openBot(_ name: String, in app: XCUIApplication) {
    let row = element("roster.\(name)", in: app, timeout: 30)
    scroll(to: row, in: app)
    row.tap()
    XCTAssertTrue(app.buttons["conversation.header"].waitForExistence(timeout: 15), app.debugDescription)
    XCTAssertFalse(app.descendants(matching: .any)["card.setup"].exists)
    app.buttons["conversation.header"].tap()
    let start = button("profile.setup", in: app)
    XCTAssertTrue(start.label.contains("Guide \(name)’s role"), start.label)
    start.tap()
    XCTAssertTrue(app.buttons["profile.close"].waitForNonExistence(timeout: 10))
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication, timeout: TimeInterval = 20) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    _ = found.waitForExistence(timeout: timeout)
    return found
  }

  @MainActor private func button(_ id: String, in app: XCUIApplication, hit: Bool = true) -> XCUIElement {
    let found = element(id, in: app, timeout: 15)
    if hit, !found.isHittable { scroll(to: found, in: app) }
    XCTAssertTrue(found.exists, "\(id)\n\(app.debugDescription)")
    if hit {
      let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: found)
      XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 10), .completed, id)
    }
    return found
  }

  @MainActor private func scroll(to element: XCUIElement, in app: XCUIApplication) {
    for _ in 0..<20 where !(element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 90) { app.swipeUp(velocity: .slow) }
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

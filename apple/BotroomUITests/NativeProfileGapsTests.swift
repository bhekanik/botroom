#if os(iOS)
import Foundation
import XCTest

final class NativeProfileGapsTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_PROFILE_GAPS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_PROFILE_GAPS_ORIGIN"] else {
      throw XCTSkip("Requires web/e2e/fixture-server.mjs with FIXTURE_HOUSEHOLD=1 FIXTURE_DELIVERIES=1.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testDetailsShowDeliveriesTheMonthAndTheBotsSkills() async throws {
    for theme in ["light", "dark"] {
      let app = launch(theme)
      openProfile("ButlerBot", in: app)
      capture(app, "details-about-\(theme)")
      let skills = reach(app.buttons["profile.skills"], in: app)
      wait(skills, "label CONTAINS 'enabled'")
      capture(app, "details-safety-\(theme)")
      let activity = reach(app.buttons["profile.activity"], in: app)
      activity.tap()
      _ = reach(app.staticTexts["A helper’s report"], in: app)
      XCTAssertTrue(app.staticTexts["Recent deliveries"].exists || app.staticTexts["RECENT DELIVERIES"].exists, app.debugDescription)
      capture(app, "details-deliveries-\(theme)")
      app.buttons["activity.close"].tap()
      skills.tap()
      XCTAssertTrue(app.navigationBars["Skills"].waitForExistence(timeout: 10), app.debugDescription)
      let built = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'botSkills.builtIn.'")).firstMatch
      XCTAssertTrue(built.waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "skills-\(theme)")
      _ = reach(built, in: app)
      built.tap()
      let use = app.switches["botSkill.enabled"]
      XCTAssertTrue(use.waitForExistence(timeout: 10), app.debugDescription)
      let before = use.value as? String
      flip(use)
      wait(use, "value != '\(before ?? "")' AND isEnabled == true")
      capture(app, "skill-bot-\(theme)")
      let reset = reach(app.buttons["botSkill.reset"], in: app)
      reset.tap()
      wait(use, "value == '\(before ?? "")' AND isEnabled == true")
      app.terminate()
    }
  }

  @MainActor func testLargestTextKeepsTheNewRowsReadable() async throws {
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openProfile("ButlerBot", in: app)
    reach(app.buttons["profile.activity"], in: app).tap()
    _ = reach(app.staticTexts["A work item"], in: app)
    capture(app, "details-deliveries-ax")
    app.buttons["activity.close"].tap()
    reach(app.buttons["profile.skills"], in: app).tap()
    XCTAssertTrue(app.navigationBars["Skills"].waitForExistence(timeout: 10))
    capture(app, "skills-ax")
  }

  @MainActor func testAGroupsAskWaitsInRequestsAndOpensTheGroup() async throws {
    let name = "Trains \(UUID().uuidString.prefix(4).lowercased())"
    let origin = origin
    let group = try await Self.makeGroup(origin, name: name)
    try await Self.until("InvestBot asks Sam") {
      let items = (try? await Self.get(origin, "/api/v1/attention")["items"] as? [[String: Any]]) ?? []
      return items.contains { $0["kind"] as? String == "escalation" && $0["groupId"] as? String == group }
    }
    for theme in ["light", "dark"] {
      let app = launch(theme)
      openProfile("InvestBot", in: app)
      let tab = app.buttons["profile.tab.work"]
      XCTAssertTrue(tab.waitForExistence(timeout: 10))
      tab.tap()
      let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'requests.row.' AND label CONTAINS %@", "InvestBot asks you in \(name)")).firstMatch
      XCTAssertTrue(row.waitForExistence(timeout: 20), app.debugDescription)
      capture(app, "requests-group-ask-\(theme)")
      if theme == "dark" {
        row.tap()
        XCTAssertTrue(app.buttons["profile.close"].waitForNonExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'which train do you want'")).firstMatch.waitForExistence(timeout: 15), app.debugDescription)
        capture(app, "group-landing-\(theme)")
      }
      app.terminate()
    }
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func openProfile(_ bot: String, in app: XCUIApplication) {
    let row = app.descendants(matching: .any).matching(identifier: "roster.\(bot)").firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 30), app.debugDescription)
    row.tap()
    let header = app.buttons["conversation.header"]
    XCTAssertTrue(header.waitForExistence(timeout: 10))
    header.tap()
    XCTAssertTrue(app.buttons["profile.close"].waitForExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: id).firstMatch
  }

  @MainActor private func reach(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    _ = element.waitForExistence(timeout: 5)
    for _ in 0..<20 where !(element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 40) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(element.exists && element.isHittable, app.debugDescription)
    return element
  }

  @MainActor private func flip(_ control: XCUIElement) {
    let inner = control.switches.firstMatch
    if inner.exists { inner.tap() } else { control.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap() }
  }

  @MainActor private func wait(_ element: XCUIElement, _ format: String) {
    let met = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND \(format)"), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [met], timeout: 20), .completed, element.exists ? "\(element.label) \(String(describing: element.value))" : "missing: \(format)")
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    if let folder = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_PROFILE_GAPS_OUTPUT"] {
      try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
      try? app.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "\(name).png"))
    }
  }

  private static func until(_ what: String, _ met: @Sendable () async -> Bool) async throws {
    for _ in 0..<480 {
      if await met() { return }
      try await Task.sleep(for: .milliseconds(250))
    }
    XCTFail("Never happened: \(what)")
  }

  private static func makeGroup(_ origin: String, name: String) async throws -> String {
    let state = try await get(origin, "/api/v1/workspace?transcript=none")
    let bots = try XCTUnwrap(state["bots"] as? [[String: Any]])
    let invest = try XCTUnwrap(bots.first { $0["name"] as? String == "InvestBot" }?["id"] as? String)
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/api/v1/groups")))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue("botroom.session_token=fixture", forHTTPHeaderField: "Cookie")
    request.httpBody = try JSONSerialization.data(withJSONObject: [
      "name": name, "people": ["account:naledi"], "botIds": [invest], "persistent": true, "operationId": UUID().uuidString,
      "message": ["content": "which train for Sam", "addressed": [invest]],
    ])
    let (data, reply) = try await URLSession.shared.data(for: request)
    let status = (reply as? HTTPURLResponse)?.statusCode ?? 0
    XCTAssertTrue((200..<300).contains(status), "\(status) \(String(decoding: data, as: UTF8.self))")
    let body = try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["data"] as? [String: Any])
    return try XCTUnwrap(body["id"] as? String)
  }

  private static func get(_ origin: String, _ path: String) async throws -> [String: Any] {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + path)))
    request.setValue("botroom.session_token=fixture", forHTTPHeaderField: "Cookie")
    let (data, _) = try await URLSession.shared.data(for: request)
    return try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["data"] as? [String: Any])
  }
}
#endif

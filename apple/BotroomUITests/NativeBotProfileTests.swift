#if os(iOS)
import Foundation
import XCTest

final class NativeBotProfileTests: XCTestCase {
  private var origin = ""
  private var output: URL?

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_PROFILE_CHECK"] == "1", let value = env["BOTROOM_NATIVE_PROFILE_ORIGIN"] else {
      throw XCTSkip("Requires the disposable profile fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    output = env["BOTROOM_NATIVE_PROFILE_OUTPUT"].map { URL(filePath: $0) }
    continueAfterFailure = false
  }

  @MainActor func testRenameFaceAndNewBotInBothAppearances() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      openProfile("Planner", in: app)
      capture(app, "profile-\(theme)")

      try await rename(app, to: "Garden", theme: theme)
      try await changeFace(app, theme: theme)
      app.buttons["profile.close"].tap()
      let header = app.buttons["conversation.header"]
      XCTAssertTrue(header.waitForExistence(timeout: 10))
      wait(header, "label == 'Garden'")
      back(app)
      XCTAssertTrue(element("roster.Garden", in: app).waitForExistence(timeout: 10))

      try await makeABot(app, theme: theme)
      app.terminate()
    }
  }

  @MainActor private func rename(_ app: XCUIApplication, to name: String, theme: String) async throws {
    app.buttons["profile.rename"].tap()
    let field = app.textFields["profile.nameField"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20) + "Notes")
    field.typeText("\n")
    XCTAssertTrue(app.staticTexts["profile.problem"].waitForExistence(timeout: 10), "A taken name stays open with the reason.")
    capture(app, "rename-refused-\(theme)")
    field.tap()
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20) + name + "\n")
    XCTAssertTrue(app.buttons["profile.undo"].waitForExistence(timeout: 10))
    wait(app.buttons["profile.rename"], "label == 'Rename \(name)'")
    XCTAssertTrue(app.buttons["profile.updateMentions"].waitForExistence(timeout: 5))
    capture(app, "renamed-\(theme)")
    app.buttons["profile.updateMentions"].tap()
    let update = app.buttons["mentions.update"]
    XCTAssertTrue(update.waitForExistence(timeout: 5))
    wait(update, "isEnabled == true AND label == 'Update 1 mention'")
    capture(app, "mentions-\(theme)")
    update.tap()
    wait(app.staticTexts["profile.notice"], "label == 'Updated 1 mention'")
    let notes = try await bots().first { $0["id"] as? String == "notes" }
    XCTAssertEqual((notes?["instructions"] as? String)?.contains("Planner"), false)
  }

  @MainActor private func changeFace(_ app: XCUIApplication, theme: String) async throws {
    let before = try await posts().count
    app.buttons["profile.face"].tap()
    XCTAssertTrue(app.buttons["face.body.star"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["face.save"].exists, "Save appears only after a change.")
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'face.body.'")).count, 12)
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'face.color.'")).count, 11)
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'face.eyes.'")).count, 3)
    app.buttons["face.body.star"].tap()
    app.buttons["face.color.magenta"].tap()
    app.buttons["face.eyes.round"].tap()
    let unsent = try await posts().count
    XCTAssertEqual(unsent, before, "The preview makes no server call.")
    capture(app, "face-\(theme)")
    app.buttons["face.save"].tap()
    wait(app.staticTexts["profile.notice"], "label == 'Face updated'")
    let planner = try await bots().first { $0["id"] as? String == "planner" }
    let face = planner?["face"] as? [String: Any]
    XCTAssertEqual([face?["body"], face?["color"], face?["eyes"]].compactMap { $0 as? String }, ["star", "magenta", "round"])
    capture(app, "face-saved-\(theme)")
  }

  @MainActor private func makeABot(_ app: XCUIApplication, theme: String) async throws {
    app.buttons["home.newBot"].tap()
    let name = app.textFields["newBot.name"]
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    capture(app, "new-bot-\(theme)")
    name.tap()
    name.typeText("Kitchen")
    let create = app.buttons["newBot.create"]
    wait(create, "isEnabled == true")
    reach(app.buttons["newBot.changeFace"], in: app).tap()
    reach(app.buttons["face.body.heart"], in: app).tap()
    capture(app, "new-bot-face-\(theme)")
    create.tap()
    let header = app.buttons["conversation.header"]
    XCTAssertTrue(header.waitForExistence(timeout: 10))
    wait(header, "label == 'Kitchen'")
    capture(app, "new-bot-open-\(theme)")
    let made = try await bots().first { $0["name"] as? String == "Kitchen" }
    XCTAssertEqual((made?["face"] as? [String: Any])?["body"] as? String, "heart")
    XCTAssertNotNil(made?["roster"])
  }

  @MainActor func testInstructionsModelSharingAndNotifications() async throws {
    try await reset()
    let app = launch("light")
    openProfile("Planner", in: app)
    reach(app.buttons["profile.instructions"], in: app).tap()
    let field = app.textViews["instructions.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText("Be brief. ")
    capture(app, "instructions-light")
    app.buttons["instructions.save"].tap()
    wait(app.staticTexts["profile.notice"], "label == 'Instructions saved'")
    app.buttons["profile.undo"].tap()
    XCTAssertTrue(app.staticTexts["profile.notice"].waitForNonExistence(timeout: 10))
    let restored = try await bots().first { $0["id"] as? String == "planner" }?["instructions"] as? String
    XCTAssertEqual(restored?.contains("Be brief."), false)

    reach(app.buttons["profile.model"], in: app).tap()
    let mini = app.buttons["models.option.openai/gpt-5.5-mini"]
    XCTAssertTrue(mini.waitForExistence(timeout: 5))
    mini.tap()
    wait(app.staticTexts["profile.notice"], "label == 'Default model changed'")

    app.buttons["profile.share"].tap()
    let sam = app.switches["share.sam"]
    XCTAssertTrue(sam.waitForExistence(timeout: 5))
    capture(app, "share-light")
    sam.switches.firstMatch.tap()
    app.buttons["share.save"].tap()
    wait(app.staticTexts["profile.notice"], "label == 'Shared Planner with Sam Rivera'")

    app.buttons["Dismiss"].firstMatch.tap()
    let notifications = reach(app.switches["profile.notifications"], in: app)
    capture(app, "notifications-light")
    notifications.switches.firstMatch.tap()
    wait(notifications, "value == '0'")
    let paths = try await posts().compactMap { $0["path"] as? String }
    XCTAssertEqual(paths, ["/api/v1/preferences/change", "/api/v1/preferences/undo", "/api/v1/preferences/change", "/api/v1/bots/planner/share", "/api/v1/bots/planner/notifications"])
  }

  @MainActor func testLostRepliesAreReadBackAndNeverSentTwice() async throws {
    try await reset(["lose": 1])
    let app = launch("light")
    openProfile("Planner", in: app)
    app.buttons["profile.face"].tap()
    app.buttons["face.color.red"].tap()
    app.buttons["face.save"].tap()
    wait(app.staticTexts["profile.notice"], "label == 'Face updated'")
    XCTAssertFalse(app.buttons["profile.undo"].exists)
    app.buttons["profile.close"].tap()
    back(app)
    try await reset(["lose": 1])
    app.buttons["home.newBot"].tap()
    let name = app.textFields["newBot.name"]
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    name.tap()
    name.typeText("Kitchen\n")
    let header = app.buttons["conversation.header"]
    XCTAssertTrue(header.waitForExistence(timeout: 15))
    wait(header, "label == 'Kitchen'")
    let creates = try await posts().compactMap { $0["path"] as? String }.filter { $0 == "/api/v1/bots" }
    XCTAssertEqual(creates.count, 1)
  }

  @MainActor func testHeartbeatChecksUndoesPausesAndKeepsQuietHours() async throws {
    for theme in ["light", "dark"] {
      try await reset(["lose": 1])
      let app = launch(theme)
      let row = element("roster.Planner", in: app)
      XCTAssertTrue(row.exists, app.debugDescription)
      row.tap()
      let header = app.buttons["conversation.header"]
      XCTAssertTrue(header.waitForExistence(timeout: 10))
      header.tap()
      XCTAssertTrue(app.buttons["profile.close"].waitForExistence(timeout: 10), app.debugDescription)
      _ = reach(app.buttons["heartbeat.run"], in: app)
      XCTAssertTrue(app.buttons["heartbeat.undo"].exists)
      capture(app, "heartbeat-\(theme)")

      app.buttons["heartbeat.run"].tap()
      wait(element("heartbeat.last", in: app), "label CONTAINS 'No change'")
      let runs = try await posts().compactMap { $0["path"] as? String }.filter { $0.hasSuffix("/heartbeat/run") }
      XCTAssertEqual(runs.count, 1, "A lost reply is read back and the check is not started twice.")

      let undo = app.buttons["heartbeat.undo"]
      if !undo.isHittable { _ = reach(undo, in: app) }
      undo.tap()
      XCTAssertTrue(undo.waitForNonExistence(timeout: 10))
      let state = app.descendants(matching: .any)["heartbeat.state"]
      for _ in 0..<3 where !state.isHittable {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.46))
          .press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7)))
      }
      capture(app, "heartbeat-undone-\(theme)")
      wait(state, "label CONTAINS 'hourly'")

      reach(app.buttons["heartbeat.pause"], in: app).tap()
      wait(app.buttons["heartbeat.pause"], "label BEGINSWITH 'Resume'")
      wait(state, "label BEGINSWITH 'Paused'")

      reach(app.buttons["heartbeat.addWindow"], in: app).tap()
      let label = app.textFields["quietWindow.label"]
      XCTAssertTrue(label.waitForExistence(timeout: 5))
      label.tap()
      label.typeText("Quiet\n")
      capture(app, "heartbeat-window-sheet-\(theme)")
      app.buttons["panelSheet.confirm"].tap()
      XCTAssertTrue(app.buttons["heartbeat.removeWindow.0"].waitForExistence(timeout: 10))
      capture(app, "heartbeat-paused-\(theme)")

      reach(app.buttons["profile.activity"], in: app).tap()
      XCTAssertTrue(element("heartbeats.run.run-old", in: app).exists)
      capture(app, "heartbeats-list-\(theme)")
      app.buttons["activity.close"].tap()
      app.buttons["profile.close"].tap()
      back(app)

      let account = app.buttons["home.accountRow"]
      XCTAssertTrue(account.waitForExistence(timeout: 20))
      account.tap()
      let entry = element("settings.quietHours", in: app)
      XCTAssertTrue(entry.exists, app.debugDescription)
      entry.tap()
      let sleep = app.buttons["quietHours.preset.Sleep"]
      XCTAssertTrue(sleep.waitForExistence(timeout: 10), app.debugDescription)
      sleep.tap()
      XCTAssertTrue(app.buttons["quietHours.remove.0"].waitForExistence(timeout: 10))
      capture(app, "quiet-hours-\(theme)")
      let saved = try await posts().filter { ($0["path"] as? String) == "/api/v1/settings/quiet-hours" }
      XCTAssertEqual((saved.first?["body"] as? [String: Any])?["expectedRevision"] as? Int, 0)
      app.terminate()
    }
  }

  @MainActor func testClearThenDeleteNeedTheirConfirmations() async throws {
    try await reset()
    let app = launch("light")
    openProfile("Planner", in: app)
    reach(app.buttons["profile.clear"], in: app).tap()
    XCTAssertTrue(app.buttons["profile.clear.confirm"].waitForExistence(timeout: 5))
    capture(app, "clear-light")
    reach(app.buttons["profile.clear.confirm"], in: app).tap()
    XCTAssertTrue(app.buttons["profile.clear.confirm"].waitForNonExistence(timeout: 10))
    app.buttons["profile.close"].tap()
    capture(app, "cleared-light")
    XCTAssertTrue(app.staticTexts["What should Planner do?"].waitForExistence(timeout: 10), app.debugDescription)
    app.buttons["conversation.header"].tap()
    reach(app.buttons["profile.delete"], in: app).tap()
    let confirm = reach(app.buttons["profile.delete.confirm"], in: app)
    XCTAssertFalse(confirm.isEnabled)
    capture(app, "delete-light")
    let field = app.textFields["profile.delete.field"]
    field.tap()
    field.typeText("Planner\n")
    XCTAssertTrue(app.buttons["home.newBot"].waitForExistence(timeout: 15), app.debugDescription)
    XCTAssertTrue(element("roster.Notes", in: app).exists)
    XCTAssertFalse(app.descendants(matching: .any)["roster.Planner"].exists)
    capture(app, "deleted-light")
  }

  @MainActor func testAMemberSeesTheOwnerRuleAndAnEmptyRosterMakesABot() async throws {
    try await reset(["mine": false])
    let app = launch("light")
    openProfile("Planner", in: app)
    XCTAssertTrue(app.staticTexts["profile.name"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["profile.rename"].exists || app.buttons["profile.face"].exists || app.buttons["profile.share"].exists)
    XCTAssertFalse(app.buttons["profile.delete"].exists || app.buttons["profile.clear"].exists || app.buttons["profile.model"].exists)
    capture(app, "member-light")
    app.terminate()

    try await reset(["empty": true])
    let empty = launch("dark")
    let make = empty.buttons["roster.newBot"]
    XCTAssertTrue(make.waitForExistence(timeout: 20))
    capture(empty, "empty-dark")
    make.tap()
    XCTAssertTrue(empty.textFields["newBot.name"].waitForExistence(timeout: 5))
  }

  @MainActor func testLargestTextKeepsEveryControlReachable() async throws {
    try await reset()
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openProfile("Planner", in: app)
    capture(app, "profile-ax")
    _ = reach(app.buttons["profile.model"], in: app)
    capture(app, "profile-ax-model")
    _ = reach(app.buttons["profile.delete"], in: app)
    app.swipeDown(velocity: .fast)
    app.swipeDown(velocity: .fast)
    app.buttons["profile.close"].tap()
    back(app)
    app.buttons["home.newBot"].tap()
    XCTAssertTrue(app.textFields["newBot.name"].waitForExistence(timeout: 5))
    capture(app, "new-bot-ax")
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launchRosterFixture()
    return app
  }

  @MainActor private func openProfile(_ name: String, in app: XCUIApplication) {
    let row = element("roster.\(name)", in: app)
    XCTAssertTrue(row.exists, app.debugDescription)
    row.tap()
    let header = app.buttons["conversation.header"]
    XCTAssertTrue(header.waitForExistence(timeout: 10))
    header.tap()
    XCTAssertTrue(app.buttons["profile.close"].waitForExistence(timeout: 10), app.debugDescription)
    XCTAssertTrue(app.staticTexts["profile.status"].waitForExistence(timeout: 10))
    let instructions = app.buttons["profile.instructions"]
    for _ in 0..<4 {
      if instructions.waitForExistence(timeout: 3) { break }
      app.swipeUp(velocity: .slow)
    }
    XCTAssertTrue(instructions.exists, app.debugDescription)
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    _ = found.waitForExistence(timeout: 20)
    return found
  }

  @MainActor private func reach(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    for _ in 0..<12 {
      if element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 40 { break }
      app.swipeUp(velocity: .slow)
    }
    XCTAssertTrue(element.exists && element.isHittable, app.debugDescription)
    return element
  }

  @MainActor private func wait(_ element: XCUIElement, _ format: String) {
    let met = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND \(format)"), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [met], timeout: 15), .completed, element.exists ? "\(element.label) \(String(describing: element.value))" : "missing: \(format)")
  }

  @MainActor private func back(_ app: XCUIApplication) {
    let button = app.navigationBars.buttons.matching(identifier: "BackButton").firstMatch
    if button.waitForExistence(timeout: 5) { button.tap() } else { app.navigationBars.buttons.firstMatch.tap() }
  }

  @MainActor private func reset(_ options: [String: Any] = [:]) async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__reset")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: options)
    _ = try await URLSession.shared.data(for: request)
  }

  @MainActor private func posts() async throws -> [[String: Any]] { try await list("/__posts") }
  @MainActor private func bots() async throws -> [[String: Any]] { try await list("/__bots") }

  @MainActor private func list(_ path: String) async throws -> [[String: Any]] {
    let (data, _) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: origin + path)))
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    return try XCTUnwrap(body["data"] as? [[String: Any]])
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = app.screenshot()
    let attachment = XCTAttachment(screenshot: shot)
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    if let output {
      try? FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
      try? shot.pngRepresentation.write(to: output.appending(path: "iphone-\(name).png"))
    }
  }
}
#endif

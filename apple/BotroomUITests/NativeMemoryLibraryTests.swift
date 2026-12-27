#if os(iOS)
import Foundation
import XCTest

final class NativeMemoryLibraryTests: XCTestCase {
  private var origin = ""
  private var output: URL?

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_LIBRARY_CHECK"] == "1", let value = env["BOTROOM_NATIVE_LIBRARY_ORIGIN"] else {
      throw XCTSkip("Requires the disposable memory and library fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    output = env["BOTROOM_NATIVE_LIBRARY_OUTPUT"].map { URL(filePath: $0) }
    continueAfterFailure = false
  }

  @MainActor func testAddEditAndForgetANote() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      openProfile("Planner", in: app)
      XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'profile.tab.'")).count, 6)
      app.buttons["profile.tab.memory"].tap()
      XCTAssertTrue(app.staticTexts["What Planner is reading now"].waitForExistence(timeout: 10))
      capture(app, "memory-\(theme)")

      menu(app.buttons["memory.actions"], "New note", in: app)
      let title = element("note.title", in: app)
      XCTAssertTrue(title.exists)
      XCTAssertFalse(app.buttons["note.save"].isEnabled)
      title.tap()
      title.typeText("The cat sitter has a key")
      let body = app.textViews["note.body"]
      body.tap()
      body.typeText("Jo keeps it. Ask before giving it to anyone else.")
      capture(app, "memory-new-\(theme)")
      app.buttons["note.save"].tap()
      XCTAssertTrue(app.buttons["note.save"].waitForNonExistence(timeout: 10))
      let stored = try await notes()
      let made = try XCTUnwrap(stored.first { $0["title"] as? String == "The cat sitter has a key" })
      let id = try XCTUnwrap(made["id"] as? String)
      let row = reach(app.buttons["memory.note.\(id)"], in: app)
      row.tap()
      _ = reach(app.buttons["Forget"], in: app)
      capture(app, "memory-note-\(theme)")

      app.buttons["Edit"].firstMatch.tap()
      XCTAssertTrue(app.textViews["note.body"].waitForExistence(timeout: 5))
      app.textViews["note.body"].tap()
      app.textViews["note.body"].typeText("Pay on Fridays. ")
      app.buttons["note.save"].tap()
      XCTAssertTrue(app.buttons["note.save"].waitForNonExistence(timeout: 10))
      let edited = try await notes().first { $0["id"] as? String == id }
      XCTAssertEqual(edited?["revision"] as? Int, 2)
      XCTAssertTrue((edited?["body"] as? String)?.contains("Pay on Fridays.") == true)

      reach(app.buttons["Forget"], in: app).tap()
      let confirm = app.buttons["confirm.run"]
      XCTAssertTrue(confirm.waitForExistence(timeout: 5))
      capture(app, "memory-forget-\(theme)")
      confirm.tap()
      XCTAssertTrue(confirm.waitForNonExistence(timeout: 10))
      XCTAssertTrue(app.buttons["memory.note.\(id)"].waitForNonExistence(timeout: 10))
      let kept = try await notes()
      XCTAssertEqual(kept.count, 3)
      app.terminate()
    }
  }

  @MainActor func testALostReplyIsReadBackAndARefusalKeepsTheWords() async throws {
    try await reset(["lose": 1])
    let app = launch("light")
    openProfile("Planner", in: app)
    app.buttons["profile.tab.memory"].tap()
    menu(app.buttons["memory.actions"], "New note", in: app)
    let title = element("note.title", in: app)
    title.tap()
    title.typeText("The cat sitter has a key")
    app.textViews["note.body"].tap()
    app.textViews["note.body"].typeText("Jo keeps it.")
    app.buttons["note.save"].tap()
    XCTAssertTrue(app.buttons["note.save"].waitForNonExistence(timeout: 10))
    let sent = try await posts()
    XCTAssertEqual(sent.filter { ($0["path"] as? String)?.hasSuffix("/knowledge/notes") == true }.count, 1)

    menu(app.buttons["memory.actions"], "New note", in: app)
    let again = element("note.title", in: app)
    again.tap()
    again.typeText("The cat sitter has a key")
    app.textViews["note.body"].tap()
    app.textViews["note.body"].typeText("Another one.")
    app.buttons["note.save"].tap()
    XCTAssertTrue(app.staticTexts["profile.problem"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.textViews["note.body"].value as? String, "Another one.")
    capture(app, "memory-refused")
  }

  @MainActor func testSearchShareAndAMembersRefusal() async throws {
    try await reset()
    let app = launch("dark")
    openProfile("Planner", in: app)
    app.buttons["profile.tab.memory"].tap()
    let field = app.textFields["memory.search"]
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.tap()
    field.typeText("school\n")
    let school = app.buttons["memory.note.22222222-2222-4222-8222-222222222222"]
    XCTAssertTrue(app.staticTexts["Notes matching “school”"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["memory.note.11111111-1111-4111-8111-111111111111"].exists)
    reach(school, in: app).tap()
    capture(app, "memory-search")
    reach(app.buttons["Share review"], in: app).tap()
    wait(app.staticTexts["profile.notice"], "label == 'Sharing review is in this chat. Nothing is shared until you approve it.'")
    capture(app, "memory-shared")
    app.terminate()

    try await reset(["mine": false])
    let member = launch("light")
    openProfile("Planner", in: member)
    member.buttons["profile.tab.memory"].tap()
    reach(member.buttons["memory.note.22222222-2222-4222-8222-222222222222"], in: member).tap()
    reach(member.buttons["Forget"], in: member).tap()
    member.buttons["confirm.run"].tap()
    wait(member.staticTexts["profile.problem"], "label == 'Only this bot’s owner can change it.'")
    capture(member, "memory-member")
  }

  @MainActor func testOpenAFileAPageAndACard() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      openProfile("Planner", in: app)
      app.buttons["profile.tab.library"].tap()
      let file = app.buttons["library.item.f1"]
      XCTAssertTrue(file.waitForExistence(timeout: 10))
      capture(app, "library-\(theme)")
      file.tap()
      let done = app.buttons.matching(NSPredicate(format: "identifier == 'QLOverlayDoneButtonAccessibilityIdentifier' OR label == 'Done' OR label == 'Close' AND identifier != 'profile.close'")).firstMatch
      XCTAssertTrue(app.staticTexts["Boiler service notes"].waitForExistence(timeout: 15) || done.waitForExistence(timeout: 5), app.debugDescription)
      capture(app, "library-file-\(theme)")
      done.tap()
      XCTAssertTrue(app.buttons["profile.tab.library"].waitForExistence(timeout: 10), app.debugDescription)

      reach(app.buttons["library.item.f3"], in: app).tap()
      XCTAssertTrue(app.webViews.staticTexts["Still"].waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.staticTexts["Scripts off"].exists)
      capture(app, "library-html-\(theme)")
      app.buttons["output.close"].tap()

      let page = app.buttons["library.page.0123456789abcdef0123456789abcdef"]
      for _ in 0..<6 where !page.isHittable { app.swipeDown(velocity: .slow) }
      page.tap()
      XCTAssertTrue(app.webViews.staticTexts["Saturday: the train at 08:14."].waitForExistence(timeout: 20), app.debugDescription)
      capture(app, "library-page-\(theme)")
      app.buttons["output.close"].tap()
      XCTAssertTrue(app.buttons["output.close"].waitForNonExistence(timeout: 5))
      app.buttons["profile.close"].tap()

      let row = app.buttons["conversation.output.card-1"]
      XCTAssertTrue(row.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "conversation-rows-\(theme)")
      row.tap()
      XCTAssertTrue(app.webViews.staticTexts["Scripts on"].waitForExistence(timeout: 20), app.debugDescription)
      capture(app, "card-\(theme)")
      app.buttons["output.close"].tap()
      XCTAssertTrue(app.buttons["output.close"].waitForNonExistence(timeout: 5))
      app.buttons["conversation.output.page-1"].tap()
      XCTAssertTrue(app.webViews.staticTexts["Weekend plan"].waitForExistence(timeout: 20))
      let reached = try await list("/__web")
      XCTAssertTrue(reached.isEmpty, "A page or a card reached the app's address: \(reached)")
      app.terminate()
    }
  }

  @MainActor func testPageActionsAndRemoval() async throws {
    try await reset()
    let app = launch("light")
    openProfile("Planner", in: app)
    app.buttons["profile.tab.library"].tap()
    let id = "library.page.0123456789abcdef0123456789abcdef"
    XCTAssertTrue(app.buttons["\(id).more"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["library.page.fedcba9876543210fedcba9876543210.more"].exists, "An expired page has no actions.")
    menu(app.buttons["\(id).more"], "Keep this page", in: app)
    wait(app.buttons[id], "label CONTAINS 'Kept'")
    app.buttons["\(id).more"].tap()
    let who = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Who can open'")).firstMatch
    XCTAssertTrue(who.waitForExistence(timeout: 5), app.debugDescription)
    capture(app, "page-menu")
    who.tap()
    let household = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Your household'")).firstMatch
    XCTAssertTrue(household.waitForExistence(timeout: 5), app.debugDescription)
    capture(app, "page-who")
    household.tap()
    wait(app.buttons[id], "label CONTAINS 'Household'")
    menu(app.buttons["\(id).more"], "Delete page…", in: app)
    let confirm = app.buttons["confirm.run"]
    XCTAssertTrue(confirm.waitForExistence(timeout: 5))
    capture(app, "page-delete")
    confirm.tap()
    XCTAssertTrue(app.buttons[id].waitForNonExistence(timeout: 10))
    menu(app.buttons["library.item.f1.more"], "Remove from Library", in: app)
    XCTAssertTrue(confirm.waitForExistence(timeout: 5))
    capture(app, "library-remove")
    confirm.tap()
    XCTAssertTrue(app.buttons["library.item.f1"].waitForNonExistence(timeout: 10))
    let removals = try await posts().filter { ($0["path"] as? String) == "/api/v1/library/f1/remove" }
    XCTAssertEqual(removals.count, 1)
  }

  @MainActor func testEmptyTabsAndLargestText() async throws {
    try await reset(["empty": true])
    let app = launch("light")
    openProfile("Planner", in: app)
    app.buttons["profile.tab.memory"].tap()
    XCTAssertTrue(app.staticTexts["Planner reads this whole conversation. Nothing has been summarised."].waitForExistence(timeout: 10))
    capture(app, "memory-empty")
    app.buttons["profile.tab.library"].tap()
    XCTAssertTrue(app.staticTexts["library.empty"].waitForExistence(timeout: 10))
    capture(app, "library-empty")
    app.terminate()

    try await reset()
    let large = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openProfile("Planner", in: large)
    reach(large.buttons["profile.tab.memory"], in: large).tap()
    capture(large, "memory-ax")
    reach(large.buttons["memory.note.22222222-2222-4222-8222-222222222222"], in: large).tap()
    _ = reach(large.buttons["Forget"], in: large)
    capture(large, "memory-ax-note")
    for _ in 0..<12 {
      if large.buttons["profile.tab.library"].isHittable { break }
      large.swipeDown(velocity: .fast)
    }
    large.buttons["profile.tab.library"].tap()
    _ = reach(large.buttons["library.item.f1.more"], in: large)
    capture(large, "library-ax")
  }

  @MainActor private func menu(_ button: XCUIElement, _ label: String, in app: XCUIApplication) {
    XCTAssertTrue(button.waitForExistence(timeout: 10), app.debugDescription)
    button.tap()
    let item = app.buttons[label]
    XCTAssertTrue(item.waitForExistence(timeout: 5), app.debugDescription)
    item.tap()
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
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
  @MainActor private func notes() async throws -> [[String: Any]] { try await list("/__notes") }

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

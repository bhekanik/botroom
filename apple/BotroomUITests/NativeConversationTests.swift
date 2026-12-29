#if os(iOS)
import Foundation
import XCTest

final class NativeConversationTests: XCTestCase {
  private var origin = ""
  private var recording = ""
  private var output: URL?

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_CONVERSATION_CHECK"] == "1", let value = env["BOTROOM_NATIVE_CONVERSATION_ORIGIN"] else {
      throw XCTSkip("Requires the disposable conversation fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    recording = env["BOTROOM_NATIVE_CONVERSATION_RECORDING"] ?? ""
    output = env["BOTROOM_NATIVE_CONVERSATION_OUTPUT"].map { URL(filePath: $0) }
    continueAfterFailure = false
  }

  @MainActor func testTheRecordsCanBeUndoneAndRestored() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      open("Planner", in: app)
      let line = element("record.about-you-a1", in: app)
      scroll(to: line, in: app)
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Remembered about you: Has two children'")).firstMatch.exists, app.debugDescription)
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Renamed Butler → Planner' AND label ENDSWITH 'by Planner at your request'")).firstMatch.exists)
      capture(app, "records-\(theme)")
      line.buttons["record.action"].tap()
      wait(line.buttons["record.action"], "label == 'Restore'")
      capture(app, "records-removed-\(theme)")
      line.buttons["record.action"].tap()
      wait(line.buttons["record.action"], "label == 'Undo'")
      let rename = element("record.preference-8", in: app)
      rename.buttons["record.action"].tap()
      wait(rename.buttons["record.action"], "enabled == false")
      capture(app, "records-undone-\(theme)")
      let sent = try await posts().compactMap { $0["path"] as? String }
      XCTAssertEqual(sent.filter { $0.hasSuffix("/a1/remove") }.count, 1)
      XCTAssertEqual(sent.filter { $0.hasSuffix("/a1/restore") }.count, 1)
      XCTAssertEqual(sent.filter { $0 == "/api/v1/preferences/undo" }.count, 1)
      app.terminate()
    }
  }

  @MainActor func testALostRecordChangeIsReadBackAndARefusalKeepsItsWords() async throws {
    try await reset(["lose": 1])
    let app = launch("light")
    open("Planner", in: app)
    let line = element("record.about-you-a1", in: app)
    scroll(to: line, in: app)
    line.buttons["record.action"].tap()
    wait(line.buttons["record.action"], "label == 'Restore'")
    let sent = try await posts().filter { ($0["path"] as? String)?.hasSuffix("/a1/remove") == true }
    XCTAssertEqual(sent.count, 1)
    try await reset(["refuse": "This changed since you opened it. Reopen About you and try again."])
    wait(line.buttons["record.action"], "label == 'Undo'")
    line.buttons["record.action"].tap()
    XCTAssertTrue(element("record.problem", in: app).waitForExistence(timeout: 10))
    XCTAssertEqual(element("record.problem", in: app).label, "This changed since you opened it. Reopen About you and try again.")
    capture(app, "records-refused")
  }

  @MainActor func testPrivateFilesCanBeDeleted() async throws {
    for theme in ["light", "dark"] {
      try await reset(theme == "light" ? [:] : ["lose": 1])
      let app = launch(theme)
      open("Planner", in: app)
      menu(app.buttons["composer.attach"], "Files & retention…", in: app)
      XCTAssertTrue(file("lease.txt", in: app).waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertTrue(file("old-notes.txt", in: app).label.contains("deleted"))
      XCTAssertTrue(file("lease.txt", in: app).label.contains("linked"))
      XCTAssertFalse(app.buttons["Delete old-notes.txt"].exists, "A file that is gone has no actions.")
      capture(app, "files-\(theme)")
      app.buttons["Delete lease.txt"].tap()
      let confirm = app.buttons["confirm.run"]
      XCTAssertTrue(confirm.waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons["Keep file"].exists)
      capture(app, "files-delete-\(theme)")
      confirm.tap()
      XCTAssertTrue(confirm.waitForNonExistence(timeout: 10))
      XCTAssertTrue(app.buttons["Delete lease.txt"].waitForNonExistence(timeout: 10))
      app.buttons["files.close"].tap()
      let attachment = app.descendants(matching: .any)
        .matching(NSPredicate(format: "identifier == 'conversation.attachment' AND label CONTAINS 'lease.txt'")).firstMatch
      scroll(to: attachment, in: app)
      wait(attachment, "label CONTAINS 'No longer available'")
      let sent = try await posts().filter { ($0["path"] as? String)?.hasSuffix("/delete") == true }
      XCTAssertEqual(sent.count, 1)
      app.terminate()
    }
  }

  @MainActor func testACardHasTheWebsActionsAndItsPage() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      open("Planner", in: app)
      let actions = app.buttons["card.actions.card-1"]
      XCTAssertTrue(actions.waitForExistence(timeout: 15), app.debugDescription)
      actions.tap()
      for label in ["View source", "Copy HTML", "Save to Library", "Make a page"] { XCTAssertTrue(app.buttons[label].waitForExistence(timeout: 5), label) }
      capture(app, "card-menu-\(theme)")
      app.buttons["View source"].tap()
      XCTAssertTrue(app.staticTexts["<h1>Weekend</h1>"].waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "card-source-\(theme)")
      let copy = app.buttons["card.source.copy"]
      let original = copy.frame
      copy.tap()
      XCTAssertEqual(copy.label, "HTML copied")
      XCTAssertEqual(copy.frame, original)
      capture(app, "card-source-copied-\(theme)")
      XCTAssertTrue(copy.wait(for: \.label, toEqual: "Copy HTML", timeout: 5))
      XCTAssertEqual(copy.frame, original)
      app.buttons["card.source.close"].tap()
      XCTAssertTrue(app.buttons["card.source.close"].waitForNonExistence(timeout: 5))
      XCTAssertFalse(app.staticTexts["message.notice"].exists)
      menu(actions, "Copy HTML", in: app)
      XCTAssertTrue(app.staticTexts["message.notice"].wait(for: \.label, toEqual: "HTML copied", timeout: 5))
      menu(actions, "Save to Library", in: app)
      wait(app.staticTexts["message.notice"], "label == 'Saved Weekend.html to the Library'")
      if theme == "dark" { try await reset(["lose": 1]) }
      menu(actions, "Make a page", in: app)
      let page = app.buttons["card.page.card-1"]
      XCTAssertTrue(page.waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "card-page-\(theme)")
      let made = try await posts().filter { ($0["path"] as? String)?.hasSuffix("/chat-planner/pages") == true }
      XCTAssertEqual(made.count, 1)
      actions.tap()
      XCTAssertTrue(app.buttons["View source"].waitForExistence(timeout: 5))
      XCTAssertFalse(app.buttons["Make a page"].exists)
      app.terminate()
    }
  }

  @MainActor func testALinkToAMessageOpensInTheApp() async throws {
    try await reset()
    let app = launch("light")
    open("Planner", in: app)
    let link = app.links["the first answer"]
    scroll(to: link, in: app)
    link.tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Answer 2.'")).firstMatch.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertEqual(app.state, .runningForeground)
    capture(app, "link-landed")
    app.terminate()
    let again = launch("light")
    open("Planner", in: again)
    scroll(to: again.links["Chef"], in: again)
    again.links["Chef"].tap()
    wait(again.buttons["conversation.header"], "label CONTAINS 'Chef'")
  }

  @MainActor func testSearchAsksABotFindsAFormerNameAndOpensTheTabs() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      search("but", in: app)
      XCTAssertTrue(app.staticTexts["Formerly Butler"].waitForExistence(timeout: 10) || element("search.bot.planner", in: app).label.contains("Formerly Butler"), app.debugDescription)
      capture(app, "search-former-\(theme)")
      type("@pla", in: app)
      let pick = app.buttons.matching(NSPredicate(format: "identifier == 'search.askPick.planner' OR label BEGINSWITH 'Ask Planner'")).firstMatch
      XCTAssertTrue(pick.waitForExistence(timeout: 5), app.debugDescription)
      capture(app, "search-ask-pick-\(theme)")
      pick.tap()
      app.typeText("keep Saturday free")
      let ask = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ask Planner: keep Saturday free'")).firstMatch
      XCTAssertTrue(ask.waitForExistence(timeout: 5), app.debugDescription)
      capture(app, "search-ask-\(theme)")
      ask.tap()
      XCTAssertTrue(app.staticTexts["Noted. I will keep Saturday free."].waitForExistence(timeout: 20), app.debugDescription)
      let sent = try await posts().filter { ($0["path"] as? String)?.hasSuffix("/chat-planner/messages") == true }
      XCTAssertEqual(sent.count, 1)
      back(app)
      search("spring beds", in: app)
      let artifact = app.buttons.matching(NSPredicate(format: "identifier == 'search.result.artifact:f1' OR label CONTAINS 'Garden budget.csv'")).firstMatch
      XCTAssertTrue(artifact.waitForExistence(timeout: 10), app.debugDescription)
      artifact.tap()
      XCTAssertTrue(app.buttons["profile.tab.library"].waitForExistence(timeout: 10), app.debugDescription)
      wait(app.buttons["profile.tab.library"], "selected == true")
      capture(app, "search-library-\(theme)")
      app.buttons["profile.close"].tap()
      back(app)
      search("toggle theme", in: app)
      XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Toggle theme'")).firstMatch.waitForExistence(timeout: 5))
      type("new bot", in: app)
      XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'New bot'")).firstMatch.waitForExistence(timeout: 5))
      capture(app, "search-actions-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testFindInABotFromAMessage() async throws {
    try await reset()
    let app = launch("light")
    open("Planner", in: app)
    let reply = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Here is the weekend.'")).firstMatch
    XCTAssertTrue(reply.waitForExistence(timeout: 15), app.debugDescription)
    reply.press(forDuration: 1.2)
    let find = app.buttons["message.find"]
    XCTAssertTrue(find.waitForExistence(timeout: 5), app.debugDescription)
    capture(app, "find-menu")
    find.tap()
    XCTAssertTrue(app.textFields["search.field"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Planner'")).firstMatch.exists, app.debugDescription)
    capture(app, "find-in-bot")
  }

  @MainActor func testTheTimezonesLastChangeCanBeUndone() async throws {
    for theme in ["light", "dark"] {
      try await reset(theme == "light" ? [:] : ["lose": 1])
      let app = launch(theme)
      openSettings(app)
      app.buttons["settings.timezone"].tap()
      let line = app.staticTexts["settings.timezone.lastChange"]
      XCTAssertTrue(line.waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertTrue(line.label.hasPrefix("Changed from Europe/London") && line.label.hasSuffix("by the bot"), line.label)
      capture(app, "timezone-\(theme)")
      app.buttons["settings.timezone.undo"].tap()
      wait(line, "label BEGINSWITH 'Changed back from Asia/Tokyo'")
      capture(app, "timezone-undone-\(theme)")
      let sent = try await posts().filter { $0["path"] as? String == "/api/v1/preferences/undo" }
      XCTAssertEqual(sent.count, 1)
      app.terminate()
    }
  }

  private let listenText = "Here is the weekend. The early train leaves after eight. Take the path along the river to the bridge, then follow the signs for the garden. The gate closes at six."

  @MainActor private func tapListen(in app: XCUIApplication) {
    let controls = app.buttons.matching(NSPredicate(format: "label == 'Listen'"))
    XCTAssertTrue(controls.firstMatch.waitForExistence(timeout: 15), app.debugDescription)
    for _ in 0..<4 where !controls.firstMatch.isHittable { app.swipeDown(velocity: .slow) }
    guard let listen = controls.allElementsBoundByIndex.last(where: { $0.isHittable }) else {
      return XCTFail("Listen is out of reach.")
    }
    listen.tap()
  }

  @MainActor func testListenAtLargestText() async throws {
    try await reset(["weekend": listenText])
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL", "-appearance.reduceMotion", "YES"])
    open("Planner", in: app)
    tapListen(in: app)
    let pause = app.buttons["playback.pause"]
    XCTAssertTrue(pause.waitForExistence(timeout: 10), app.debugDescription)
    pause.tap()
    wait(pause, "label == 'Resume reading'")
    let rate = app.buttons["playback.rate"]
    menu(rate, "1.25×", in: app)
    wait(rate, "label == 'Playback speed 1.25×'")
    capture(app, "listen-ax")
    var targets = [CGRect]()
    for name in ["rate", "script", "rewind", "pause", "forward", "stop"] {
      let button = app.buttons["playback.\(name)"]
      XCTAssertTrue(button.isHittable, name)
      let frame = button.frame
      XCTAssertTrue(app.frame.contains(frame), name)
      XCTAssertGreaterThanOrEqual(frame.width.rounded(), 44, name)
      XCTAssertGreaterThanOrEqual(frame.height.rounded(), 44, name)
      XCTAssertFalse(targets.contains { $0.intersects(frame) }, name)
      targets.append(frame)
    }
    app.buttons["playback.stop"].tap()
    XCTAssertTrue(pause.waitForNonExistence(timeout: 5))
  }

  @MainActor func testListenAndAutomaticReading() async throws {
    try await reset(["weekend": listenText])
    let app = launch("light")
    open("Planner", in: app)
    tapListen(in: app)
    let rate = app.buttons["playback.rate"]
    XCTAssertTrue(rate.waitForExistence(timeout: 10), app.debugDescription)
    XCTAssertTrue(app.buttons["Stop reading"].firstMatch.exists)
    capture(app, "listen-light")
    let pause = app.buttons["playback.pause"]
    pause.tap()
    wait(pause, "label == 'Resume reading'")
    let pausedFrame = pause.frame
    menu(rate, "1.25×", in: app)
    wait(rate, "label == 'Playback speed 1.25×'")
    XCTAssertEqual(pause.frame, pausedFrame)
    back(app)
    XCTAssertTrue(app.buttons["playback.stop"].waitForExistence(timeout: 5), "Reading continues away from the conversation.")
    capture(app, "listen-home")
    app.buttons["playback.stop"].tap()
    XCTAssertTrue(app.buttons["playback.stop"].waitForNonExistence(timeout: 5))
    app.terminate()

    try await reset(["autoRead": true])
    let auto = launch("dark")
    open("Planner", in: auto)
    XCTAssertTrue(auto.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Here is the weekend.'")).firstMatch.waitForExistence(timeout: 15))
    XCTAssertFalse(auto.buttons["playback.stop"].waitForExistence(timeout: 3), "An earlier reply is not read.")
    element("composer.field", in: auto).tap()
    auto.typeText("Keep Saturday free")
    auto.buttons["composer.send"].tap()
    XCTAssertTrue(auto.buttons["playback.stop"].waitForExistence(timeout: 20), auto.debugDescription)
    capture(auto, "auto-read-dark")
    auto.terminate()

    try await reset()
    let settings = launch("light")
    openSettings(settings)
    let tools = settings.buttons["settings.tools"]
    for _ in 0..<6 where !(tools.exists && tools.isHittable) { settings.swipeUp(velocity: .slow) }
    tools.tap()
    XCTAssertTrue(settings.buttons["settings.voice"].waitForExistence(timeout: 10), settings.debugDescription)
    settings.buttons["settings.voice"].tap()
    let toggle = settings.switches["settings.voice.autoRead"]
    for _ in 0..<6 where !(toggle.exists && toggle.isHittable) { settings.swipeUp(velocity: .slow) }
    XCTAssertTrue(toggle.exists, settings.debugDescription)
    capture(settings, "auto-read-setting")
    toggle.switches.firstMatch.exists ? toggle.switches.firstMatch.tap() : toggle.tap()
    let saved = try await posted("/api/v1/voice/settings")
    XCTAssertEqual(saved["autoRead"] as? Bool, true)
  }

  @MainActor func testAGroupHasMentionsDictationAReviewAndIsRead() async throws {
    for theme in ["light", "dark"] {
      try await reset(["waiting": true])
      let app = launch(theme, extra: ["--native-home-fixture-dictation", recording])
      element("roster.group.weekend", in: app).tap()
      XCTAssertTrue(app.staticTexts["Chef needs you"].waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.staticTexts["Garden is working · for Sam"].exists || app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Garden is working · for Sam'")).firstMatch.exists)
      _ = try await posted("/api/v1/groups/weekend/read")
      capture(app, "group-\(theme)")
      let review = app.buttons["group.review.chef"]
      XCTAssertTrue(review.waitForExistence(timeout: 5), app.debugDescription)
      review.tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'shop@example.com'")).firstMatch.waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "group-review-\(theme)")
      app.buttons["thread.close"].tap()
      XCTAssertTrue(app.buttons["thread.close"].waitForNonExistence(timeout: 5))
      let field = app.descendants(matching: .any).matching(identifier: "group.composer.field").firstMatch
      field.tap()
      app.typeText("Thanks @Gar")
      let mention = app.buttons["group.mention.garden"]
      XCTAssertTrue(mention.waitForExistence(timeout: 5), app.debugDescription)
      capture(app, "group-mention-\(theme)")
      mention.tap()
      wait(field, "value CONTAINS 'Thanks @Garden'")
      XCTAssertTrue(mention.waitForNonExistence(timeout: 5), "A picked name closes the menu.")
      let mic = app.descendants(matching: .any).matching(identifier: "composer.dictate").firstMatch
      mic.tap()
      let proceed = app.buttons["composer.dictation.continue"]
      if proceed.waitForExistence(timeout: 2) { proceed.tap() }
      XCTAssertTrue(element("composer.dictation.status", in: app).exists)
      try await Task.sleep(for: .seconds(1.5))
      capture(app, "group-dictation-\(theme)")
      mic.tap()
      wait(field, "value CONTAINS 'bring a salad'")
      app.buttons["group.composer.send"].tap()
      let sent = try await posted("/api/v1/groups/weekend/messages")
      XCTAssertTrue((sent["content"] as? String)?.hasPrefix("Thanks @Garden bring a salad") == true, "\(sent)")
      app.terminate()
    }
  }

  @MainActor func testTheLargestText() async throws {
    try await reset(["waiting": true])
    let large = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
    let app = launch("light", extra: large)
    open("Planner", in: app)
    let line = element("record.about-you-a1", in: app)
    scroll(to: line, in: app)
    capture(app, "records-ax")
    app.terminate()
    let files = launch("light", extra: large)
    open("Planner", in: files)
    menu(files.buttons["composer.attach"], "Files & retention…", in: files)
    XCTAssertTrue(file("lease.txt", in: files).waitForExistence(timeout: 10), files.debugDescription)
    capture(files, "files-ax")
    files.terminate()
    let group = launch("light", extra: large)
    element("roster.group.weekend", in: group).tap()
    XCTAssertTrue(group.staticTexts["Chef needs you"].waitForExistence(timeout: 15))
    capture(group, "group-ax")
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func open(_ name: String, in app: XCUIApplication) {
    let row = element("roster.\(name)", in: app)
    XCTAssertTrue(row.exists, app.debugDescription)
    row.tap()
    XCTAssertTrue(app.buttons["conversation.header"].waitForExistence(timeout: 10))
  }

  @MainActor private func openSettings(_ app: XCUIApplication) {
    let account = app.buttons["home.accountRow"]
    XCTAssertTrue(account.waitForExistence(timeout: 20), app.debugDescription)
    account.tap()
    XCTAssertTrue(app.buttons["settings.timezone"].waitForExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func search(_ words: String, in app: XCUIApplication) {
    let button = app.buttons["home.search"]
    XCTAssertTrue(button.waitForExistence(timeout: 20), app.debugDescription)
    button.tap()
    type(words, in: app)
  }

  @MainActor private func type(_ words: String, in app: XCUIApplication) {
    let field = app.textFields["search.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 10), app.debugDescription)
    let clear = app.buttons["Clear search"]
    if clear.exists { clear.tap() }
    field.tap()
    app.typeText(words)
  }

  @MainActor private func menu(_ button: XCUIElement, _ label: String, in app: XCUIApplication) {
    XCTAssertTrue(button.waitForExistence(timeout: 15), app.debugDescription)
    button.tap()
    let item = app.buttons[label]
    XCTAssertTrue(item.waitForExistence(timeout: 5), app.debugDescription)
    if item.frame.maxY > app.frame.maxY {
      let start = item.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
      start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -item.frame.height)))
    }
    item.tap()
  }

  @MainActor private func file(_ name: String, in app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'files.item.' AND label CONTAINS %@", name)).firstMatch
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    _ = found.waitForExistence(timeout: 20)
    return found
  }

  @MainActor private func scroll(to element: XCUIElement, in app: XCUIApplication) {
    for _ in 0..<10 where !(element.exists && element.isHittable) { app.swipeDown(velocity: .slow) }
    for _ in 0..<10 where !(element.exists && element.isHittable) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(element.exists, app.debugDescription)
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

  @MainActor private func posted(_ path: String) async throws -> [String: Any] {
    for _ in 0..<40 {
      if let found = try await posts().last(where: { $0["path"] as? String == path }) { return found["body"] as? [String: Any] ?? [:] }
      try await Task.sleep(for: .milliseconds(250))
    }
    XCTFail("Nothing was posted to \(path).")
    return [:]
  }

  @MainActor private func posts() async throws -> [[String: Any]] {
    let (data, _) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: origin + "/__posts")))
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

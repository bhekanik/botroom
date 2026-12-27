#if os(iOS)
import Foundation
import XCTest

final class NativeWorkComputerTests: XCTestCase {
  private var origin = ""
  private var output: URL?

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_WORK_CHECK"] == "1", let value = env["BOTROOM_NATIVE_WORK_ORIGIN"] else {
      throw XCTSkip("Requires the disposable work and computer fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    output = env["BOTROOM_NATIVE_WORK_OUTPUT"].map { URL(filePath: $0) }
    continueAfterFailure = false
  }

  @MainActor func testWorkShowsItsStateAndItsWatch() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      openTab("work", in: app)
      XCTAssertEqual(tabs(app), ["details", "memory", "work", "library", "computer", "trust"])
      XCTAssertTrue(app.staticTexts["Book the Whitby train"].waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertTrue(app.staticTexts["Waiting on: You to choose a time"].exists)
      capture(app, "work-\(theme)")
      reach(app.buttons["watch.change.s2"], in: app).tap()
      XCTAssertTrue(app.switches["standing.mail_archive"].waitForExistence(timeout: 5), app.debugDescription)
      flip(app.switches["standing.mail_archive"])
      capture(app, "work-standing-\(theme)")
      app.buttons["standing.save"].tap()
      XCTAssertTrue(app.staticTexts["Does on its own: archive the mail, put one of your labels on the mail"].waitForExistence(timeout: 10), app.debugDescription)
      let pause = reach(app.buttons["watch.toggle.s2"], in: app)
      pause.tap()
      wait(pause, "label == 'Resume'")
      capture(app, "work-paused-\(theme)")
      app.terminate()
    }
    try await reset(["lose": 1])
    let app = launch("light")
    openTab("work", in: app)
    reach(app.buttons["watch.remove.s2"], in: app).tap()
    XCTAssertTrue(app.buttons["watch.remove.s2"].waitForNonExistence(timeout: 10))
    let sent = try await posts("/api/v1/schedules/s2/delete")
    XCTAssertEqual(sent.count, 1, "A removal whose reply is lost is read back, not sent again.")
    XCTAssertEqual((sent.first?["body"] as? [String: Any])?["expectedRevision"] as? Int, 3)
  }

  @MainActor func testRequestsOpenTheirMessageAndTakeFeedback() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      openTab("work", in: app)
      let row = app.buttons["requests.row.chat-planner:conversation-q1"]
      XCTAssertTrue(row.waitForExistence(timeout: 10), app.debugDescription)
      app.buttons["requests.feedback.conversation-q1"].tap()
      XCTAssertTrue(app.staticTexts["requests.saved.conversation-q1"].waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "requests-\(theme)")
      row.tap()
      XCTAssertTrue(app.buttons["profile.close"].waitForNonExistence(timeout: 5))
      XCTAssertTrue(app.buttons["conversation.header"].waitForExistence(timeout: 5))
      capture(app, "requests-landed-\(theme)")
      app.terminate()
    }
    let sent = try await posts("/api/v1/chats/chat-planner/question-feedback")
    XCTAssertEqual(sent.count, 1)
    let more = launch("light")
    openTab("details", in: more)
    reach(more.buttons["profile.activity"], in: more).tap()
    XCTAssertTrue(more.buttons["requests.past.intent-q2"].waitForExistence(timeout: 10))
    let older = more.buttons["requests.more"]
    for _ in 0..<40 {
      if older.exists && older.isHittable { break }
      more.swipeUp(velocity: .fast)
    }
    older.tap()
    XCTAssertTrue(older.waitForNonExistence(timeout: 10))
  }

  @MainActor func testLookingAtTheComputerWakesNothing() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      openTab("computer", in: app)
      XCTAssertTrue(element("computer.still", in: app).exists, app.debugDescription)
      wait(app.staticTexts["computer.caption"], "label == 'This is what Planner last saw'")
      capture(app, "computer-\(theme)")
      try await Task.sleep(for: .seconds(4))
      let sent = try await posts()
      XCTAssertTrue(sent.allSatisfy { ($0["path"] as? String)?.contains("computer") == false }, "\(sent)")
      let job = reach(app.buttons["job.recent.j3"], in: app)
      job.tap()
      XCTAssertTrue(app.staticTexts["ending.words"].waitForExistence(timeout: 5), app.debugDescription)
      _ = reach(app.staticTexts["Output or progress was cut at its safety limit."], in: app)
      capture(app, "computer-jobs-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testStartClickRunAndRelease() async throws {
    for theme in ["light", "dark"] {
      try await reset(theme == "light" ? [:] : ["lose": 1])
      let app = launch(theme)
      openTab("computer", in: app)
      reach(app.buttons["computer.start"], in: app).tap()
      wait(app.staticTexts["computer.controller"], "label == 'You have control'")
      let screen = element("computer.screen", in: app)
      wait(screen, "value == ''")
      reach(screen, in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)).tap()
      try await eventually("The click reaches the server") {
        try await self.posts("/api/v1/chats/chat-planner/bot-computer/actions").contains { (($0["body"] as? [String: Any])?["action"] as? [String: Any])?["type"] as? String == "click" }
      }
      try await Task.sleep(for: .seconds(1))
      capture(app, "computer-control-\(theme)")
      reach(app.buttons["computer.shell"], in: app).tap()
      let field = element("control.text", in: app)
      field.tap()
      field.typeText("ls")
      app.buttons["control.send"].tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'ran: ls'")).firstMatch.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "computer-shell-\(theme)")
      app.buttons["panelSheet.cancel"].tap()
      reach(app.buttons["computer.release"], in: app).tap()
      XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5))
      capture(app, "computer-release-\(theme)")
      app.buttons["confirm.run"].tap()
      XCTAssertTrue(app.buttons["computer.start"].waitForExistence(timeout: 10), app.debugDescription)
      let released = try await posts("/api/v1/chats/chat-planner/bot-computer/release")
      XCTAssertEqual(released.count, 1)
      XCTAssertNil((released.first?["body"] as? [String: Any])?["attestation"], "Nothing is attested that the person did not tick.")
      let acquired = try await posts("/api/v1/chats/chat-planner/bot-computer/acquire")
      XCTAssertEqual(acquired.count, 1)
      app.terminate()
    }
  }

  @MainActor func testTakeOverHandBackAndClear() async throws {
    try await reset(["cloud": "bot"])
    let app = launch("dark")
    openTab("computer", in: app)
    wait(app.staticTexts["computer.controller"], "label == 'Needs you at the keyboard'")
    capture(app, "computer-needs-you")
    reach(app.buttons["computer.takeOver"], in: app).tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5))
    capture(app, "computer-takeover")
    app.buttons["confirm.run"].tap()
    wait(app.staticTexts["computer.controller"], "label == 'You have control'")
    reach(app.buttons["computer.handBack"], in: app).tap()
    wait(app.staticTexts["computer.controller"], "label == 'Needs you at the keyboard'")
    reach(app.buttons["computer.details"], in: app).tap()
    app.buttons["computer.clear"].tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5))
    app.buttons["confirm.run"].tap()
    wait(app.buttons["computer.clear"], "label == 'Check clearing'")
    capture(app, "computer-clearing")
    app.buttons["computer.clear"].tap()
    wait(app.buttons["computer.clear"], "label == 'Clear files and sign-ins'")
    let cleared = try await posts("/api/v1/bots/planner/computer/clear")
    XCTAssertEqual(Set(cleared.compactMap { ($0["body"] as? [String: Any])?["operationId"] as? String }).count, 1)
    XCTAssertEqual(cleared.count, 2)
  }

  @MainActor func testAMemberSeesNoOwnersControls() async throws {
    try await reset(["mine": false])
    let app = launch("light")
    openTab("computer", in: app)
    XCTAssertTrue(element("computer.still", in: app).exists)
    XCTAssertFalse(app.buttons["computer.details"].exists)
    XCTAssertFalse(app.staticTexts["Recent actions"].exists)
    let reads = try await list("/__reads").compactMap { $0["path"] as? String }
    XCTAssertFalse(reads.contains("/api/v1/bots/planner/computer/actions"))
  }

  @MainActor func testComposerRunsAJobAndSchedulesATask() async throws {
    for theme in ["light", "dark"] {
      try await reset(theme == "light" ? [:] : ["lose": 1])
      let app = launch(theme)
      openBot("Planner", in: app)
      compose("Run on a computer…", in: app)
      let workspace = element("run.workspace", in: app)
      XCTAssertFalse(app.buttons["run.start"].isEnabled)
      workspace.tap()
      workspace.typeText("house\n")
      let command = element("run.command", in: app)
      command.tap()
      command.typeText("receipts")
      capture(app, "composer-run-\(theme)")
      app.buttons["run.start"].tap()
      XCTAssertTrue(app.buttons["run.start"].waitForNonExistence(timeout: 10))
      let jobs = try await posts("/api/v1/chats/chat-planner/jobs")
      XCTAssertEqual(jobs.count, 1)
      XCTAssertEqual(((jobs.first?["body"] as? [String: Any])?["job"] as? [String: Any])?["command"] as? String, "receipts")

      compose("Schedule a task…", in: app)
      let task = element("schedule.prompt", in: app)
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'next runs'")).firstMatch.waitForExistence(timeout: 10) || element("schedule.preview", in: app).label.contains("next runs"), app.debugDescription)
      task.tap()
      task.typeText("Check the weather")
      capture(app, "composer-schedule-\(theme)")
      wait(app.buttons["schedule.save"], "enabled == true")
      app.buttons["schedule.save"].tap()
      XCTAssertTrue(app.buttons["schedule.save"].waitForNonExistence(timeout: 10))
      let made = try await posts("/api/v1/chats/chat-planner/schedules")
      XCTAssertEqual(made.count, 1)
      app.terminate()
    }
  }

  @MainActor func testAScheduleIsEditedUndoneAndAStaleOneRefused() async throws {
    try await reset()
    let app = launch("light")
    openTab("work", in: app)
    let row = reach(app.buttons["schedule.edit.s1"], in: app)
    capture(app, "details-schedules")
    row.tap()
    let task = element("schedule.prompt", in: app)
    wait(task, "value == 'Send me the plan for the day'")
    task.tap()
    task.typeText(" and the weather")
    capture(app, "schedule-edit")
    wait(app.buttons["schedule.save"], "enabled == true")
    app.buttons["schedule.save"].tap()
    wait(app.staticTexts["profile.notice"], "label == 'Schedule saved'")
    app.buttons["profile.undo"].tap()
    XCTAssertTrue(app.buttons["profile.undo"].waitForNonExistence(timeout: 10))
    let stored = try await list("/__schedules")
    XCTAssertTrue(stored.contains { $0["id"] as? String == "s1" && $0["prompt"] as? String == "Send me the plan for the day" }, "\(stored)")

    reach(app.buttons["schedule.edit.s1"], in: app).tap()
    let again = element("schedule.prompt", in: app)
    try await post("/__edit", ["id": "s1", "prompt": "Changed on the web"])
    again.tap()
    again.typeText(" please")
    wait(app.buttons["schedule.save"], "enabled == true")
    app.buttons["schedule.save"].tap()
    wait(app.staticTexts["profile.problem"], "label == 'This schedule changed since you opened it.'")
    capture(app, "schedule-stale")
  }

  @MainActor func testEmptyTabsAndLargestText() async throws {
    try await reset(["empty": true, "noWorkers": true])
    let app = launch("light")
    openTab("work", in: app)
    XCTAssertTrue(app.staticTexts["work.none"].waitForExistence(timeout: 10))
    app.buttons["profile.tab.computer"].tap()
    XCTAssertTrue(app.staticTexts["computer.idle"].waitForExistence(timeout: 10))
    capture(app, "computer-empty")
    reach(app.buttons["computer.run"], in: app).tap()
    XCTAssertTrue(app.staticTexts["run.unpaired"].waitForExistence(timeout: 10))
    capture(app, "run-unpaired")
    app.terminate()

    try await reset(["cloud": "mine"])
    let large = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openBot("Planner", in: large)
    large.buttons["conversation.header"].tap()
    reach(large.buttons["profile.tab.work"], in: large).tap()
    _ = reach(large.staticTexts["Book the Whitby train"], in: large)
    capture(large, "work-ax")
    for _ in 0..<16 {
      if large.buttons["profile.tab.computer"].isHittable { break }
      large.swipeDown(velocity: .fast)
    }
    reach(large.buttons["profile.tab.computer"], in: large).tap()
    _ = reach(large.buttons["computer.release"], in: large)
    capture(large, "computer-ax")
  }

  @MainActor private func tabs(_ app: XCUIApplication) -> [String] {
    app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'profile.tab.'")).allElementsBoundByIndex.map { String($0.identifier.dropFirst("profile.tab.".count)) }
  }

  @MainActor private func compose(_ label: String, in app: XCUIApplication) {
    let add = app.buttons["composer.attach"]
    XCTAssertTrue(add.waitForExistence(timeout: 10))
    wait(add, "hittable == true")
    add.tap()
    let item = app.buttons[label]
    XCTAssertTrue(item.waitForExistence(timeout: 5), app.debugDescription)
    item.tap()
  }

  @MainActor private func flip(_ control: XCUIElement) {
    let inner = control.switches.firstMatch
    if inner.exists { inner.tap() } else { control.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap() }
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func openBot(_ name: String, in app: XCUIApplication) {
    let row = element("roster.\(name)", in: app)
    XCTAssertTrue(row.exists, app.debugDescription)
    row.tap()
    XCTAssertTrue(app.buttons["conversation.header"].waitForExistence(timeout: 10))
  }

  @MainActor private func openTab(_ tab: String, in app: XCUIApplication) {
    openBot("Planner", in: app)
    app.buttons["conversation.header"].tap()
    XCTAssertTrue(app.buttons["profile.close"].waitForExistence(timeout: 10), app.debugDescription)
    let button = app.buttons["profile.tab.\(tab)"]
    XCTAssertTrue(button.waitForExistence(timeout: 10), app.debugDescription)
    button.tap()
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    _ = found.waitForExistence(timeout: 20)
    return found
  }

  @MainActor private func reach(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    _ = element.waitForExistence(timeout: 3)
    for _ in 0..<16 {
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

  @MainActor private func eventually(_ what: String, _ check: () async throws -> Bool) async throws {
    for _ in 0..<40 {
      if try await check() { return }
      try await Task.sleep(for: .milliseconds(250))
    }
    XCTFail(what)
  }

  @MainActor private func reset(_ options: [String: Any] = [:]) async throws { try await post("/__reset", options) }

  @MainActor private func post(_ path: String, _ body: [String: Any]) async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + path)))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    _ = try await URLSession.shared.data(for: request)
  }

  @MainActor private func posts(_ path: String? = nil) async throws -> [[String: Any]] {
    try await list("/__posts").filter { path == nil || $0["path"] as? String == path }
  }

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

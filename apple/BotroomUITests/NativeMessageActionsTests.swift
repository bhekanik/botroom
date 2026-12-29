#if os(iOS)
import Foundation
import XCTest

final class NativeMessageActionsTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_MESSAGE_ACTIONS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_MESSAGE_ACTIONS_ORIGIN"] else {
      throw XCTSkip("Requires the disposable message actions fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testEachActionRunsOnce() async throws {
    for theme in ["light", "dark"] {
      try await Self.reset(at: origin)
      let app = launch(theme)
      capture(app, "actions-row-\(theme)")
      let regenerate = app.buttons["message.regenerate"].firstMatch
      let original = regenerate.frame

      more(app)
      for label in ["How was this done?", "Save as memory", "Save to Library", "Copy link to message", "Regenerate with another model…"] {
        XCTAssertTrue(app.buttons[label].waitForExistence(timeout: 5), label)
      }
      capture(app, "actions-more-\(theme)")
      app.buttons["Copy link to message"].tap()
      expect(app.staticTexts["message.notice"], "Link copied")
      capture(app, "actions-link-\(theme)")

      more(app)
      app.buttons["Save to Library"].tap()
      expect(app.staticTexts["message.notice"], "Saved Stay near the canal.md to the Library")
      let openLibrary = app.buttons["message.notice.action"]
      XCTAssertTrue(openLibrary.isHittable)
      XCTAssertGreaterThanOrEqual(openLibrary.frame.minY, original.maxY)
      XCTAssertEqual(regenerate.frame, original)
      capture(app, "actions-library-\(theme)")

      more(app)
      app.buttons["Save as memory"].tap()
      let title = app.descendants(matching: .any)["message.memory.title"].firstMatch
      XCTAssertTrue(title.waitForExistence(timeout: 5))
      XCTAssertEqual(title.value as? String, "Stay near the canal")
      capture(app, "actions-memory-\(theme)")
      app.buttons["message.memory.save"].tap()
      expect(app.staticTexts["message.notice"], "Saved to ButlerBot’s memory")

      app.buttons["message.regenerate"].firstMatch.tap()
      XCTAssertTrue(app.staticTexts["Replaced by a newer reply"].waitForExistence(timeout: 10))
      wait(app, for: "Breakfast is included.")
      capture(app, "actions-regenerated-\(theme)")

      more(app)
      app.buttons["Regenerate with another model…"].tap()
      let sonnet = app.buttons["models.option.openrouter/anthropic/claude-sonnet-5.5"]
      XCTAssertTrue(sonnet.waitForExistence(timeout: 5))
      XCTAssertFalse(app.buttons["models.option.openai/gpt-5.5"].exists)
      XCTAssertFalse(app.buttons["models.option.openrouter/google/gemini-3.5-flash"].exists)
      capture(app, "actions-models-\(theme)")
      sonnet.tap()
      wait(app, for: "Claude Sonnet 5.5 also picks")

      app.buttons["message.edit"].firstMatch.tap()
      let field = app.textViews["message.edit.field"]
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      XCTAssertFalse(app.buttons["message.edit.send"].isEnabled)
      field.tap()
      field.typeText(" Only two rooms.")
      capture(app, "actions-edit-\(theme)")
      app.buttons["message.edit.send"].tap()
      XCTAssertTrue(field.waitForNonExistence(timeout: 10))
      wait(app, for: "Mill Lofts")
      XCTAssertTrue(app.staticTexts["Edited"].waitForExistence(timeout: 5))
      capture(app, "actions-edited-\(theme)")
      for _ in 0..<4 where !app.staticTexts["Replaced by your edit"].exists { app.swipeDown(velocity: .slow) }
      XCTAssertTrue(app.staticTexts["Replaced by your edit"].exists, app.debugDescription)
      capture(app, "actions-replaced-\(theme)")

      let sent = try await Self.posts(at: origin)
      XCTAssertEqual(sent.posts.map { $0["area"] as? String }, ["library", "memory", "retry", "retry", "retry"])
      let bodies = sent.posts.suffix(3).compactMap { $0["body"] as? [String: Any] }
      XCTAssertEqual(bodies.map { $0["expectedRunId"] as? String }, ["run-2", "run-3", "run-4"])
      XCTAssertEqual(bodies[1]["model"] as? [String: String], ["provider": "openrouter", "id": "anthropic/claude-sonnet-5.5"])
      XCTAssertEqual(bodies[1]["scope"] as? String, "once")
      XCTAssertTrue((bodies[2]["content"] as? String)?.hasSuffix("Only two rooms.") == true)
      app.terminate()
    }
  }

  @MainActor func testTheCopiedLinkNamesTheReply() async throws {
    try await Self.reset(at: origin)
    let app = launch("light")
    more(app)
    app.buttons["Copy link to message"].tap()
    expect(app.staticTexts["message.notice"], "Link copied")
    let regenerate = app.buttons["message.regenerate"].firstMatch
    let original = regenerate.frame
    XCTAssertTrue(app.staticTexts["message.notice"].waitForNonExistence(timeout: 5))
    XCTAssertEqual(regenerate.frame, original)
    let field = app.descendants(matching: .any)["composer.field"].firstMatch
    field.tap()
    field.press(forDuration: 1.2)
    XCTAssertTrue(app.menuItems["Paste"].waitForExistence(timeout: 5), app.debugDescription)
    app.menuItems["Paste"].tap()
    let words = "\(origin)/b/butler/c/chat-butler?card=received-113"
    let pasted = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", words), object: field)
    XCTAssertEqual(XCTWaiter.wait(for: [pasted], timeout: 5), .completed, "\(field.value ?? "")")
  }

  @MainActor func testTheContextMenuOffersTheSameActions() async throws {
    try await Self.reset(at: origin)
    let app = launch("light")
    let reply = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Two rooms are left'")).firstMatch
    XCTAssertTrue(reply.waitForExistence(timeout: 10))
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Stay near the canal'")).firstMatch
      .coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1.2)
    for label in ["Copy", "Listen", "Reply", "React", "Regenerate", "How was this done?", "Save as memory", "Save to Library", "Copy link to message", "Regenerate with another model…"] {
      XCTAssertTrue(app.buttons[label].firstMatch.waitForExistence(timeout: 5), "\(label)\n\(app.debugDescription)")
    }
    capture(app, "actions-context")
  }

  @MainActor func testALostReplyIsReadBackAndNothingIsSentTwice() async throws {
    try await Self.reset(at: origin, #"{"lose":["library","memory","retry"]}"#)
    let app = launch("light")
    more(app)
    app.buttons["Save to Library"].tap()
    expect(app.staticTexts["message.notice"], "Saved Stay near the canal.md to the Library")
    more(app)
    app.buttons["Save as memory"].tap()
    XCTAssertTrue(app.buttons["message.memory.save"].waitForExistence(timeout: 5))
    app.buttons["message.memory.save"].tap()
    expect(app.staticTexts["message.notice"], "Saved to ButlerBot’s memory")
    app.buttons["message.edit"].firstMatch.tap()
    let field = app.textViews["message.edit.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText(" Only two rooms.")
    app.buttons["message.edit.send"].tap()
    XCTAssertTrue(field.waitForNonExistence(timeout: 20))
    wait(app, for: "Mill Lofts")
    let sent = try await Self.posts(at: origin)
    XCTAssertEqual(sent.posts.map { $0["area"] as? String }, ["library", "memory", "retry"])
    XCTAssertEqual([sent.library, sent.notes, sent.runs], [1, 1, 3])
  }

  @MainActor func testARefusalSaysWhyAndKeepsTheWords() async throws {
    try await Self.reset(at: origin, #"{"refuse":{"retry":"Your Botroom key has no credit.","memory":"Invalid knowledge title.","library":"That is too large to save (256 KB at most)."}}"#)
    let app = launch("light")
    app.buttons["message.edit"].firstMatch.tap()
    let field = app.textViews["message.edit.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText(" Only two rooms.")
    app.buttons["message.edit.send"].tap()
    expect(app.staticTexts["message.edit.problem"], "Couldn’t send your edit. Your Botroom key has no credit.")
    XCTAssertTrue((field.value as? String)?.hasSuffix("Only two rooms.") == true)
    capture(app, "actions-edit-refused")
    app.buttons["Cancel"].firstMatch.tap()
    if app.buttons["Discard Changes"].waitForExistence(timeout: 1) { app.buttons["Discard Changes"].tap() }
    XCTAssertTrue(field.waitForNonExistence(timeout: 5))
    XCTAssertFalse(app.staticTexts["Couldn’t send your edit. Your Botroom key has no credit."].exists)
    more(app)
    app.buttons["Save to Library"].tap()
    expect(app.staticTexts["message.notice"], "Couldn’t save to the Library. That is too large to save (256 KB at most).")
    capture(app, "actions-library-refused")
    app.buttons["message.notice.action"].tap()
    expect(app.staticTexts["message.notice"], "Saved Stay near the canal.md to the Library")
    more(app)
    app.buttons["Save as memory"].tap()
    app.buttons["message.memory.save"].tap()
    expect(app.staticTexts["message.memory.problem"], "Invalid knowledge title.")
    capture(app, "actions-memory-refused")
  }

  @MainActor func testAPersonWhoCannotWriteOrOwnTheBotSeesOnlyCopyLink() async throws {
    try await Self.reset(at: origin, #"{"mine":false,"canSend":false}"#)
    let app = launch("light")
    more(app)
    XCTAssertTrue(app.buttons["Copy link to message"].waitForExistence(timeout: 5))
    for label in ["Save as memory", "Save to Library", "Regenerate with another model…"] { XCTAssertFalse(app.buttons[label].exists, label) }
    XCTAssertFalse(app.buttons["message.regenerate"].exists || app.buttons["message.edit"].exists)
  }

  @MainActor func testLargestTextKeepsTheSheetsReachable() async throws {
    try await Self.reset(at: origin, #"{"refuse":{"memory":"Invalid knowledge title.","library":"That is too large to save (256 KB at most)."}}"#)
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    capture(app, "actions-row-ax")
    more(app)
    app.buttons["Save to Library"].firstMatch.tap()
    let notice = app.staticTexts["message.notice"]
    expect(notice, "Couldn’t save to the Library. That is too large to save (256 KB at most).")
    XCTAssertTrue(app.buttons["message.notice.action"].isHittable)
    let dismiss = app.buttons["message.notice.dismiss"]
    XCTAssertTrue(dismiss.isHittable)
    capture(app, "actions-library-refused-ax")
    dismiss.tap()
    XCTAssertTrue(notice.waitForNonExistence(timeout: 5))
    more(app)
    app.buttons["Save as memory"].firstMatch.tap()
    XCTAssertTrue(app.buttons["message.memory.save"].waitForExistence(timeout: 5))
    capture(app, "actions-memory-ax")
    let save = app.buttons["message.memory.save"]
    XCTAssertTrue(save.isHittable)
    save.tap()
    let problem = app.staticTexts["message.memory.problem"]
    expect(problem, "Invalid knowledge title.")
    XCTAssertTrue(problem.wait(for: \.isHittable, toEqual: true, timeout: 5))
    XCTAssertTrue(save.isHittable)
    capture(app, "actions-memory-refused-ax")
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "--native-home-fixture-open", "bot:butler",
                           "-appearance.colorScheme", theme] + extra
    app.launch()
    XCTAssertTrue(app.buttons["More actions"].firstMatch.waitForExistence(timeout: 20), app.debugDescription)
    return app
  }

  @MainActor private func more(_ app: XCUIApplication) {
    let all = app.buttons.matching(identifier: "More actions")
    XCTAssertTrue(all.firstMatch.waitForExistence(timeout: 10))
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      (0..<all.count).contains { all.element(boundBy: $0).isHittable }
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 10), .completed)
    let visible = (0..<all.count).map { all.element(boundBy: $0) }.filter(\.isHittable)
    visible.last?.tap()
    XCTAssertTrue(app.buttons["How was this done?"].waitForExistence(timeout: 5))
  }

  @MainActor private func wait(_ app: XCUIApplication, for words: String) {
    let found = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words, words)).firstMatch
    XCTAssertTrue(found.waitForExistence(timeout: 15), "\(words)\n\(app.debugDescription)")
  }

  @MainActor private func expect(_ element: XCUIElement, _ label: String) {
    let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", label), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 15), .completed, element.exists ? element.label : "missing")
  }

  private static func reset(at origin: String, _ options: String = "{}") async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__reset")))
    request.httpMethod = "POST"
    request.httpBody = Data(options.utf8)
    _ = try await URLSession.shared.data(for: request)
  }

  private static func posts(at origin: String) async throws -> (posts: [[String: Any]], library: Int, notes: Int, runs: Int) {
    let (data, _) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: origin + "/__posts")))
    let body = try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["data"] as? [String: Any])
    return (try XCTUnwrap(body["posts"] as? [[String: Any]]), body["library"] as? Int ?? 0, body["notes"] as? Int ?? 0, body["runs"] as? Int ?? 0)
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

#if os(iOS)
import Foundation
import XCTest

final class NativeBotListTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_LIST_CHECK"] == "1", let value = env["BOTROOM_NATIVE_LIST_ORIGIN"] else {
      throw XCTSkip("Requires the disposable bot list fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testEachRowSaysWhatWaitsOnceAndTheRowsAddUpToTheCount() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = launch(theme)
      try await Task.sleep(for: .seconds(1))
      capture(app, "list-\(theme)")
      let waiting = ["PA": "Needs your approval · 2 waiting", "Budget": "Couldn’t finish · the provider was busy", "Chef": "Needs your approval"]
      for (name, words) in waiting {
        let label = row(app, name).label
        XCTAssertEqual(label.components(separatedBy: words).count, 2, label)
      }
      XCTAssertTrue(row(app, "News").label.contains("New reply"), row(app, "News").label)
      XCTAssertFalse(row(app, "Calm").label.contains("Needs"), row(app, "Calm").label)
      app.swipeUp()
      let groups = ["weekend": "Chef asks you", "kitchen": "Chef needs your approval", "club": "Unread messages"]
      for (id, words) in groups {
        XCTAssertTrue(group(app, id).waitForExistence(timeout: 10), app.debugDescription)
        let label = group(app, id).label
        XCTAssertEqual(label.components(separatedBy: words).count, 2, label)
      }
      let count = try await Self.count(at: origin)
      XCTAssertEqual(count, 6)
      capture(app, "list-groups-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testUnreadMarkersDoNotWaitForTheChatAttentionRequest() async throws {
    for latestOnly in [false, true] {
      try await reset(["holdChatAttention": true, "replyIds": latestOnly ? [44] : [12, 44]])
      let app = launch(latestOnly ? "dark" : "light")
      let news = row(app, "News")
      XCTAssertTrue(news.label.contains("New reply"), news.label)
      news.tap()
      XCTAssertTrue(text("Answer 44.", app).waitForExistence(timeout: 10), app.debugDescription)
      let earlier = app.buttons["conversation.earlierUnread"]
      let divider = app.descendants(matching: .any)["conversation.newMessages"]
      if latestOnly {
        XCTAssertTrue(divider.exists, app.debugDescription)
        XCTAssertFalse(earlier.exists)
      } else {
        XCTAssertTrue(earlier.isHittable, app.debugDescription)
        XCTAssertEqual(earlier.label, "1 earlier unread message")
      }
      capture(app, latestOnly ? "divider-before-refresh" : "earlier-before-refresh")
      var request = URLRequest(url: URL(string: "\(origin)/__release-attention")!)
      request.httpMethod = "POST"
      let (data, _) = try await URLSession.shared.data(for: request)
      let envelope = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
      XCTAssertEqual((envelope["data"] as? [String: Bool])?["held"], true)
      app.terminate()
    }
  }

  @MainActor func testRowsOpenTheirPreviewAndMenusOpenWaitingItems() async throws {
    try await reset()
    let app = launch("light")
    XCTAssertTrue(row(app, "PA").label.contains("Answer 44."))
    row(app, "PA").tap()
    try await see(text("Answer 44.", app), in: app)
    back(app)
    row(app, "PA").press(forDuration: 1)
    app.buttons["Needs your approval · 2 waiting"].tap()
    try await see(text("landlord@example.com", app), in: app)
    capture(app, "landing-card-light")
    back(app)
    row(app, "News").tap()
    try await see(text("Answer 44.", app), in: app)
    let earlier = app.buttons["conversation.earlierUnread"]
    XCTAssertTrue(earlier.waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "landing-latest-light")
    earlier.tap()
    try await see(text("Answer 12.", app), in: app)
    XCTAssertTrue(earlier.waitForNonExistence(timeout: 5))
    capture(app, "landing-earlier-unread-light")
    try await until { try await Self.posts(at: self.origin).contains { $0.path.hasSuffix("/read-through") && $0.body["chatId"] as? String == "chat-news" } }
    back(app)
    try await until { !self.row(app, "News").label.contains("New reply") }
    row(app, "Chef").tap()
    try await see(text("Hello. I am here.", app), in: app)
    XCTAssertFalse(app.buttons["thread.close"].exists)
    back(app)
    row(app, "Chef").press(forDuration: 1)
    app.buttons["Needs your approval"].tap()
    XCTAssertTrue(app.buttons["thread.close"].waitForExistence(timeout: 15), app.debugDescription)
    XCTAssertTrue(text("tiles@example.com", app).waitForExistence(timeout: 15))
    capture(app, "landing-handoff-light")
    app.buttons["thread.close"].tap()
    back(app)
    app.swipeUp()
    group(app, "weekend").tap()
    try await see(text("the two quotes disagree", app), in: app)
    capture(app, "landing-group-light")
    back(app)
    XCTAssertTrue(group(app, "kitchen").waitForExistence(timeout: 10))
    group(app, "kitchen").tap()
    XCTAssertTrue(app.buttons["group.review.chef"].waitForExistence(timeout: 15))
    app.buttons["group.review.chef"].tap()
    XCTAssertTrue(text("oven@example.com", app).waitForExistence(timeout: 15))
    capture(app, "landing-group-decision-light")
    app.terminate()
  }

  @MainActor func testAFailureLeavesItsRowOnceItIsOpened() async throws {
    try await reset()
    let app = launch("light")
    row(app, "Budget").tap()
    XCTAssertTrue(app.descendants(matching: .any)["composer.field"].waitForExistence(timeout: 15))
    try await until { try await Self.posts(at: self.origin).contains { $0.path.hasSuffix("/attention/seen") && $0.body["runId"] as? String == "run-chat-budget" } }
    back(app)
    try await until { !self.row(app, "Budget").label.contains("Couldn’t finish") }
    XCTAssertTrue(row(app, "Budget").label.contains("Answer 44."))
    app.terminate()
  }

  @MainActor func testMarkAllAsReadIsInTheListsMenu() async throws {
    try await reset(["refuse": "/read-through"])
    let app = launch("light")
    openListMenu(app)
    capture(app, "menu-light")
    app.buttons["Mark all as read"].firstMatch.tap()
    XCTAssertTrue(app.alerts["Couldn’t mark them as read."].waitForExistence(timeout: 10), app.debugDescription)
    app.alerts.buttons["Try again"].tap()
    try await until { !self.row(app, "News").label.contains("New reply") && !self.group(app, "club").label.contains("Unread") }
    let sent = try await Self.posts(at: origin).filter { $0.path.hasSuffix("/read-through") }
    XCTAssertEqual(sent.map { $0.body["through"] as? Int }, [40, 40])
    let marks = sent.last?.body["groups"] as? [[String: Any]]
    XCTAssertEqual(marks?.map { $0["groupId"] as? String }, ["club"], "Only the unread group is marked.")
    XCTAssertEqual(marks?.first?["through"] as? Int, 7, "Through the message the list showed.")
    XCTAssertTrue(row(app, "PA").label.contains("Needs your approval"), "A read never settles a decision.")
    app.terminate()
  }

  @MainActor func testTheListAtTheLargestTextSize() async throws {
    try await reset()
    let app = launch("light", more: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    capture(app, "list-largest-text-light")
    app.terminate()
  }

  @MainActor private func launch(_ theme: String, more: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + more
    app.launch()
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 20))
    XCTAssertTrue(row(app, "PA").waitForExistence(timeout: 20), app.debugDescription)
    return app
  }

  @MainActor private func row(_ app: XCUIApplication, _ name: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: "roster.\(name)").firstMatch }
  @MainActor private func group(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: "roster.group.\(id)").firstMatch }

  @MainActor private func text(_ words: String, _ app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "(label CONTAINS %@ OR value CONTAINS %@) AND elementType IN {48, 52}", words, words)).firstMatch
  }

  @MainActor private func see(_ element: XCUIElement, in app: XCUIApplication) async throws {
    XCTAssertTrue(element.waitForExistence(timeout: 20), app.debugDescription)
    try await Task.sleep(for: .seconds(2))
    let visible = app.frame.insetBy(dx: 0, dy: 40)
    XCTAssertTrue(visible.contains(CGPoint(x: element.frame.midX, y: max(element.frame.minY, visible.minY + 1))) && element.frame.maxY > visible.minY, "\(element.frame)")
  }

  @MainActor private func back(_ app: XCUIApplication) {
    app.navigationBars.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(row(app, "Calm").waitForExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func openListMenu(_ app: XCUIApplication) {
    let title = app.navigationBars.firstMatch.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Botroom'")).firstMatch
    XCTAssertTrue(title.waitForExistence(timeout: 10), app.navigationBars.firstMatch.debugDescription)
    title.tap()
    XCTAssertTrue(app.buttons["Mark all as read"].firstMatch.waitForExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let image = app.screenshot()
    let attachment = XCTAttachment(screenshot: image)
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    if let folder = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_LIST_OUTPUT"] {
      try? image.pngRepresentation.write(to: URL(fileURLWithPath: folder).appending(path: "\(name).png"))
    }
  }

  @MainActor private func until(_ condition: @MainActor () async throws -> Bool) async throws {
    let end = ContinuousClock.now.advanced(by: .seconds(12))
    while ContinuousClock.now < end {
      if try await condition() { return }
      try await Task.sleep(for: .milliseconds(200))
    }
    XCTFail("Timed out.")
  }

  private struct Post { let path: String; let body: [String: Any] }

  @MainActor private func reset(_ options: [String: Any] = [:]) async throws {
    var request = URLRequest(url: URL(string: "\(origin)/__reset")!)
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: options)
    _ = try await URLSession.shared.data(for: request)
  }

  private static func read(_ path: String, at origin: String) async throws -> Any? {
    let (data, _) = try await URLSession.shared.data(from: URL(string: "\(origin)\(path)")!)
    return (try JSONSerialization.jsonObject(with: data) as? [String: Any])?["data"]
  }

  private static func count(at origin: String) async throws -> Int? { (try await read("/__count", at: origin) as? [String: Any])?["count"] as? Int }

  private static func posts(at origin: String) async throws -> [Post] {
    (try await read("/__posts", at: origin) as? [[String: Any]] ?? []).map { Post(path: $0["path"] as? String ?? "", body: $0["body"] as? [String: Any] ?? [:]) }
  }
}
#endif

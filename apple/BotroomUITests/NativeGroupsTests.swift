import Foundation
import XCTest

final class NativeGroupsTests: XCTestCase {
  private struct Audit: Decodable {
    struct Post: Decodable { let kind: String; let operationId: String; let botId: String?; let add: Bool?; let name: String?; let persistent: Bool? }
    struct Group: Decodable { let id: String; let name: String; let bots: [String]; let people: [String]; let persistent: Bool; let archived: Bool; let messages: [String] }
    let posts: [Post]
    let groups: [Group]
  }

  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_GROUPS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_GROUPS_ORIGIN"] else {
      throw XCTSkip("Requires the disposable groups fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testMakeAGroupAddAndRemoveABotAndLeave() throws {
    try scenario(["empty": true, "lose": ["groups", "members"]])
    let app = open("light")
    waitHome(app)
    tapNewGroup(app)
    let naledi = app.buttons["newGroup.person.account:naledi"]
    XCTAssertTrue(naledi.waitForExistence(timeout: 10))
    capture(app, "new-empty")
    XCTAssertFalse(app.buttons["newGroup.start"].isEnabled)
    naledi.tap()
    app.buttons["newGroup.bot.pa"].tap()
    XCTAssertTrue(app.descendants(matching: .any)["newGroup.exposure"].firstMatch.waitForExistence(timeout: 5), "A private bot's notice names who can talk to it.")
    capture(app, "new-chosen")
    let name = app.textFields["newGroup.name"]
    reveal(name, in: app)
    name.tap()
    name.typeText("Garden lunch")
    let message = app.descendants(matching: .any)["newGroup.message"].firstMatch
    message.tap()
    message.typeText("What should we cook on Saturday?")
    capture(app, "new-ready")
    app.buttons["newGroup.start"].tap()
    XCTAssertTrue(app.buttons["group.header"].waitForExistence(timeout: 20), "The group opens after its lost reply is read back.")
    XCTAssertTrue(text(app, "What should we cook on Saturday?").waitForExistence(timeout: 10))
    XCTAssertEqual(try audit().posts.map(\.kind), ["groups"])
    XCTAssertEqual(try audit().groups.map(\.name), ["Garden lunch"])
    capture(app, "made")

    app.buttons["group.header"].tap()
    let count = app.staticTexts["group.panel.count"]
    XCTAssertTrue(count.waitForExistence(timeout: 10))
    XCTAssertEqual(count.label, "2 people · 1 bot")
    capture(app, "panel")
    let add = app.buttons["Add a bot"].firstMatch
    reveal(add, in: app)
    waitEnabled(add)
    add.tap()
    let gardener = app.buttons["Gardener"].firstMatch
    let opened = gardener.waitForExistence(timeout: 5)
    capture(app, "add-menu")
    XCTAssertTrue(opened)
    gardener.tap()
    let remove = app.buttons["Remove Gardener"]
    XCTAssertTrue(remove.waitForExistence(timeout: 15), "An added bot whose reply was lost shows once.")
    XCTAssertEqual(try audit().posts.filter { $0.kind == "members" }.count, 1)
    waitEnabled(remove)
    remove.tap()
    let cancel = app.buttons["confirm.cancel"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 5))
    capture(app, "remove-confirm")
    cancel.tap()
    XCTAssertTrue(remove.waitForExistence(timeout: 5))
    remove.tap()
    let confirm = app.buttons["confirm.run"]
    XCTAssertTrue(confirm.waitForExistence(timeout: 5))
    confirm.tap()
    XCTAssertTrue(remove.waitForNonExistence(timeout: 10))
    XCTAssertEqual(try audit().groups.first?.bots, ["pa"])

    let leave = app.buttons["group.leave"]
    reveal(leave, in: app)
    waitEnabled(leave)
    leave.tap()
    let leaving = app.buttons["confirm.run"]
    XCTAssertTrue(leaving.waitForExistence(timeout: 5))
    leaving.tap()
    XCTAssertTrue(app.buttons["home.accountRow"].waitForExistence(timeout: 15), "Leaving returns to the roster.")
    XCTAssertFalse(app.alerts["This group isn’t available"].waitForExistence(timeout: 2))
    XCTAssertTrue(app.descendants(matching: .any)["roster.group.made-1"].waitForNonExistence(timeout: 5))
    let posts = try audit().posts
    XCTAssertEqual(posts.map(\.kind), ["groups", "members", "members", "leave"])
    XCTAssertEqual(Set(posts.map(\.operationId)).count, 4)
    XCTAssertTrue(try audit().groups.isEmpty)
  }

  @MainActor func testKeepRetryAndWhatThisBotSaw() throws {
    try scenario(["closing": true, "lose": ["retry"], "refuse": ["leave": "Try again in a moment."]])
    let app = open("dark")
    openGroup(app, "weekend")
    XCTAssertTrue(app.buttons["group.keepIt"].waitForExistence(timeout: 10))
    capture(app, "closing")
    waitEnabled(app.buttons["group.keepIt"])
    app.buttons["group.keepIt"].tap()
    XCTAssertTrue(app.buttons["group.keepIt"].waitForNonExistence(timeout: 10))

    let retry = app.buttons["Retry"].firstMatch
    XCTAssertTrue(retry.waitForExistence(timeout: 10))
    app.buttons["Try another model"].firstMatch.tap()
    XCTAssertTrue(app.buttons["models.option.openai/gpt-5.5-mini"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["models.option.openai/gpt-5.5"].exists, "The model that failed is not offered again.")
    capture(app, "retry-models")
    app.buttons["Cancel"].firstMatch.tap()
    retry.tap()
    XCTAssertTrue(text(app, "It is in the calendar.").waitForExistence(timeout: 15))
    XCTAssertEqual(try audit().posts.filter { $0.kind == "retry" }.count, 1, "A lost retry reply is read back and not sent again.")
    capture(app, "retried")

    let more = app.buttons.matching(identifier: "More actions")
    XCTAssertTrue(more.firstMatch.waitForExistence(timeout: 5))
    more.element(boundBy: more.count - 1).tap()
    let saw = app.buttons["What this bot saw"].firstMatch
    XCTAssertTrue(saw.waitForExistence(timeout: 5))
    saw.tap()
    XCTAssertTrue(text(app, "6 messages in range. 3 shown to Chef, 3 left out.").waitForExistence(timeout: 10))
    capture(app, "saw")
    app.buttons["group.saw.done"].tap()

    app.buttons["group.header"].tap()
    let leave = app.buttons["group.leave"]
    reveal(leave, in: app)
    waitEnabled(leave)
    leave.tap()
    let leaveConfirm = app.buttons["confirm.run"]
    XCTAssertTrue(leaveConfirm.waitForExistence(timeout: 5))
    leaveConfirm.tap()
    let problem = app.staticTexts["profile.problem"]
    XCTAssertTrue(problem.waitForExistence(timeout: 10))
    XCTAssertTrue(problem.isHittable, "The reason shows where the person pressed.")
    XCTAssertEqual(problem.label, "Try again in a moment.")
    capture(app, "refused")
    XCTAssertEqual(try audit().groups.first?.name, "Weekend")
    XCTAssertEqual(try audit().groups.first?.persistent, true)
  }

  @MainActor func testATidiedGroupIsRestoredAndAGroupRemovedElsewhereSaysSo() throws {
    try scenario(["archived": true])
    let app = open("light")
    openGroup(app, "weekend")
    let restore = app.buttons["group.restore"]
    XCTAssertTrue(restore.waitForExistence(timeout: 10))
    capture(app, "tidied")
    waitEnabled(restore)
    restore.tap()
    XCTAssertTrue(app.descendants(matching: .any)["group.composer.field"].firstMatch.waitForExistence(timeout: 10))
    try scenario(["empty": true])
    let gone = app.alerts["This group isn’t available"]
    XCTAssertTrue(gone.waitForExistence(timeout: 15))
    gone.buttons["Go home"].tap()
    XCTAssertTrue(app.buttons["home.accountRow"].waitForExistence(timeout: 5))
  }

  @MainActor func testCaptureTheStates() throws {
    for scheme in ["light", "dark"] {
      try scenario(["closing": true, "theirs": true])
      let app = open(scheme)
      waitHome(app)
      XCTAssertTrue(app.descendants(matching: .any)["roster.group.weekend"].firstMatch.waitForExistence(timeout: 10))
      sleep(1)
      capture(app, "home-\(scheme)")
      tapNewGroup(app)
      XCTAssertTrue(app.buttons["newGroup.person.account:naledi"].waitForExistence(timeout: 10))
      app.buttons["newGroup.person.account:naledi"].tap()
      app.buttons["newGroup.bot.pa"].tap()
      sleep(1)
      capture(app, "new-\(scheme)")
      app.buttons["newGroup.cancel"].tap()
      openGroup(app, "weekend")
      sleep(2)
      capture(app, "conversation-\(scheme)")
      app.buttons["group.header"].tap()
      XCTAssertTrue(app.staticTexts["group.panel.count"].waitForExistence(timeout: 10))
      sleep(1)
      capture(app, "panel-top-\(scheme)")
      app.swipeUp()
      sleep(1)
      capture(app, "panel-bottom-\(scheme)")
      app.terminate()
    }
    try scenario(["closing": true])
    let large = open("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL"])
    waitHome(large)
    tapNewGroup(large)
    XCTAssertTrue(large.buttons["newGroup.person.account:naledi"].waitForExistence(timeout: 10))
    large.buttons["newGroup.person.account:naledi"].tap()
    sleep(1)
    capture(large, "new-ax")
    large.buttons["newGroup.cancel"].tap()
    let row = large.descendants(matching: .any)["roster.group.weekend"].firstMatch
    for _ in 0..<4 where !row.exists || !row.isHittable { large.swipeUp() }
    row.tap()
    XCTAssertTrue(large.buttons["group.header"].waitForExistence(timeout: 10))
    sleep(2)
    capture(large, "conversation-ax")
    large.buttons["group.header"].tap()
    XCTAssertTrue(large.staticTexts["group.panel.count"].waitForExistence(timeout: 10))
    sleep(1)
    capture(large, "panel-ax")
  }

  @MainActor private func open(_ scheme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", scheme] + extra
    app.launch()
    return app
  }

  @MainActor private func waitHome(_ app: XCUIApplication, timeout: TimeInterval = 30) {
    XCTAssertTrue(app.buttons["home.accountRow"].waitForExistence(timeout: timeout), app.debugDescription)
  }

  @MainActor private func tapNewGroup(_ app: XCUIApplication) {
    let direct = app.buttons["home.newGroup"]
    if direct.exists && direct.isHittable { direct.tap(); return }
    let more = app.buttons["OverflowBarButtonItem"]
    XCTAssertTrue(more.waitForExistence(timeout: 10), app.debugDescription)
    more.tap()
    let item = app.buttons["New group"].firstMatch
    XCTAssertTrue(item.waitForExistence(timeout: 5), app.debugDescription)
    item.tap()
  }

  @MainActor private func openGroup(_ app: XCUIApplication, _ id: String) {
    let row = app.descendants(matching: .any)["roster.group.\(id)"].firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 30))
    row.tap()
    XCTAssertTrue(app.buttons["group.header"].waitForExistence(timeout: 10))
  }

  @MainActor private func text(_ app: XCUIApplication, _ words: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  @MainActor private func reveal(_ element: XCUIElement, in app: XCUIApplication) {
    for _ in 0..<6 {
      if element.exists && element.isHittable { break }
      app.swipeUp()
    }
    XCTAssertTrue(element.waitForExistence(timeout: 5), app.debugDescription)
  }

  @MainActor private func waitEnabled(_ element: XCUIElement) {
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 10), .completed)
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = app.screenshot()
    if let folder = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_GROUPS_OUTPUT"] {
      try? shot.pngRepresentation.write(to: URL(filePath: folder).appending(path: "iphone-\(name).png"))
    }
    let kept = XCTAttachment(screenshot: shot)
    kept.name = name
    kept.lifetime = .keepAlways
    add(kept)
  }

  private func scenario(_ control: [String: Any]) throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__scenario")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: control)
    _ = try fetch(request)
  }

  private func audit() throws -> Audit {
    try JSONDecoder().decode(Audit.self, from: fetch(URLRequest(url: try XCTUnwrap(URL(string: origin + "/__audit")))))
  }

  private func fetch(_ request: URLRequest) throws -> Data {
    let done = expectation(description: "fixture")
    nonisolated(unsafe) var body: Data?
    URLSession.shared.dataTask(with: request) { data, _, _ in body = data; done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
    return try XCTUnwrap(body)
  }
}

import Foundation
import XCTest

final class NativeAnswerCardsTests: XCTestCase {
  private var origin = ""
  private var audit = URL(filePath: "/")

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_CARDS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_CARDS_ORIGIN"], let file = env["BOTROOM_NATIVE_CARDS_AUDIT"] else {
      throw XCTSkip("Requires the disposable answer-cards fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    audit = URL(filePath: file)
    continueAfterFailure = false
  }

  @MainActor func testEditedEmailGoesOnceAndLeavesNothing() throws {
    try scenario("send-pending")
    let app = open()
    let edit = app.buttons["card.edit"]
    XCTAssertTrue(edit.waitForExistence(timeout: 20))
    edit.tap()
    let body = app.textFields["card.editBody"]
    XCTAssertTrue(body.waitForExistence(timeout: 5))
    body.tap()
    body.typeText("Please pay by Friday. ")
    app.buttons["card.send"].tap()
    XCTAssertTrue(gone(app.buttons["card.send"]), "Send leaves nothing once the server answers.")
    let posts = try decisions()
    XCTAssertEqual(posts.count, 1)
    let edited = try XCTUnwrap((posts[0]["emailEdit"] as? [String: Any])?["body"] as? String)
    XCTAssertNotEqual(edited, "Hi Sam, invoice 1042 is due on 12 December. The details are in my last email. Thanks, Alex")
    XCTAssertTrue(edited.contains("Friday"), "The edited text, not the original, is what goes.")
    XCTAssertEqual(posts[0]["decision"] as? String, "allow")
  }

  @MainActor func testDontSendLeavesOnePlainLine() throws {
    try scenario("send-pending")
    let app = open()
    let deny = app.buttons["card.dontSend"]
    XCTAssertTrue(deny.waitForExistence(timeout: 20))
    deny.tap()
    let record = app.descendants(matching: .any)["card.record"]
    XCTAssertTrue(record.waitForExistence(timeout: 10))
    XCTAssertTrue(record.label.hasPrefix("You denied: send to sam@example.com"))
    XCTAssertEqual(try decisions().map { $0["decision"] as? String }, ["deny"])
  }

  @MainActor func testACardThatChangedSaysSoAndSendsNothingElse() throws {
    try scenario("send-pending", changed: true)
    let app = open()
    let send = app.buttons["card.send"]
    XCTAssertTrue(send.waitForExistence(timeout: 20))
    send.tap()
    let notice = app.descendants(matching: .any)["card.notice"]
    XCTAssertTrue(notice.waitForExistence(timeout: 10))
    XCTAssertTrue(notice.label.contains("changed since you opened it"))
    XCTAssertEqual(try decisions().count, 1)
  }

  @MainActor private func open() -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                           "--native-home-fixture-open", "bot:butler", "-appearance.colorScheme", "light"]
    app.launch()
    return app
  }

  @MainActor private func gone(_ element: XCUIElement) -> Bool {
    let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
    return XCTWaiter.wait(for: [gone], timeout: 10) == .completed
  }

  private func scenario(_ name: String, changed: Bool = false) throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__scenario")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["name": name, "changed": changed])
    let done = expectation(description: "scenario")
    URLSession.shared.dataTask(with: request) { _, _, _ in done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
    try? FileManager.default.removeItem(at: audit)
  }

  private func decisions() throws -> [[String: Any]] {
    let data = try Data(contentsOf: audit)
    let rows = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [[String: Any]])
    return rows.filter { ($0["path"] as? String)?.hasSuffix("/decision") == true }.compactMap { $0["body"] as? [String: Any] }
  }
}

import Foundation
import XCTest

final class NativeAttachmentsTests: XCTestCase {
  private struct Audit: Decodable {
    struct Upload: Decodable { let id: String; let name: String; let mime: String; let bytes: Int; let sha: String }
    struct Submit: Decodable { let operationId: String; let text: String; let attachmentIds: [String]? }
    let uploads: [Upload]
    let submits: [Submit]
    let deleted: [String]
    let reads: [String]
    let files: [String]
    let messages: Int
  }

  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_ATTACHMENTS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_ATTACHMENTS_ORIGIN"] else {
      throw XCTSkip("Requires the disposable attachments fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testAPhotoFromTheLibraryGoesOnceWhenBothRepliesAreLost() throws {
    try scenario(["loseUploads": 1, "loseSends": 1])
    let app = open("light")
    choosePhoto(app)
    let retry = app.buttons["composer.attachment.retry"]
    XCTAssertTrue(retry.waitForExistence(timeout: 20), "A lost upload reply offers Retry.")
    XCTAssertFalse(app.buttons["composer.send"].exists)
    capture(app, "upload-failed")
    retry.tap()
    XCTAssertTrue(app.descendants(matching: .any)["composer.attachment.ready"].waitForExistence(timeout: 20))
    XCTAssertFalse(app.buttons["composer.send"].exists, "A message needs words.")
    capture(app, "ready-no-words")
    let field = app.descendants(matching: .any)["composer.field"].firstMatch
    field.tap()
    field.typeText("What is this plant?")
    capture(app, "ready")
    app.buttons["composer.send"].tap()
    let sent = app.descendants(matching: .any)["conversation.attachment"].firstMatch
    XCTAssertTrue(sent.waitForExistence(timeout: 20))
    XCTAssertTrue(reply(app).waitForExistence(timeout: 20))
    XCTAssertTrue(sent.exists, "The photo stays on the sent message after the transcript has it.")
    XCTAssertFalse(app.descendants(matching: .any)["composer.attachment.ready"].exists)
    let audit = try audit()
    XCTAssertEqual(audit.uploads.count, 2)
    XCTAssertEqual(Set(audit.uploads.map { $0.id + $0.sha + $0.name }).count, 1, "The retry is the same upload.")
    XCTAssertEqual(audit.uploads[0].mime, "image/jpeg")
    XCTAssertLessThanOrEqual(audit.uploads[0].bytes, 4 * 1024 * 1024)
    XCTAssertEqual(audit.files.count, 1)
    XCTAssertEqual(audit.submits.count, 1)
    XCTAssertEqual(audit.submits.first?.attachmentIds, audit.files)
    XCTAssertEqual(audit.messages, 1)
    XCTAssertEqual(audit.reads.filter { $0 == audit.submits[0].operationId }.isEmpty, false, "The lost send reply is read, not posted again.")
    app.terminate()
    app.launch()
    XCTAssertTrue(app.descendants(matching: .any)["conversation.attachment"].firstMatch.waitForExistence(timeout: 20), "The photo is on the message after a relaunch.")
    sleep(2)
    capture(app, "sent")
    XCTAssertEqual(try self.audit().submits.count, 1)
    XCTAssertEqual(try self.audit().uploads.count, 2)
  }

  @MainActor func testADraftKeepsItsPhotoAndRemoveDeletesIt() throws {
    try scenario([:])
    let app = open("dark")
    choosePhoto(app)
    XCTAssertTrue(app.descendants(matching: .any)["composer.attachment.ready"].waitForExistence(timeout: 30))
    capture(app, "draft")
    app.terminate()
    app.launch()
    let kept = app.descendants(matching: .any)["composer.attachment.ready"]
    XCTAssertTrue(kept.waitForExistence(timeout: 20))
    app.buttons["composer.attachment.remove"].tap()
    XCTAssertTrue(kept.waitForNonExistence(timeout: 5))
    let deadline = Date.now.addingTimeInterval(10)
    while try audit().deleted.isEmpty, Date.now < deadline { usleep(200_000) }
    let audit = try audit()
    XCTAssertEqual(audit.uploads.count, 1)
    XCTAssertEqual(audit.deleted, audit.uploads.map(\.id))
    XCTAssertTrue(audit.submits.isEmpty)
  }

  @MainActor func testAMessageThatDidNotGoCanBeDismissed() throws {
    let text = "Never mind the watering plan for next week"
    for swipes in [false, true] {
      try scenario(["dropSends": 1])
      let app = open("dark")
      let field = app.descendants(matching: .any)["composer.field"].firstMatch
      field.tap()
      field.typeText(text)
      app.buttons["composer.send"].tap()
      let dismiss = app.buttons["composer.unsent.dismiss"]
      XCTAssertTrue(dismiss.waitForExistence(timeout: 20))
      field.tap()
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: text.count))
      capture(app, "unsent-\(swipes ? "swipe" : "button")")
      if swipes {
        let words = app.staticTexts[text].firstMatch
        let start = words.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: -160, dy: 0)))
      } else {
        dismiss.tap()
      }
      XCTAssertTrue(dismiss.waitForNonExistence(timeout: 5))
      XCTAssertFalse(app.buttons["composer.notice.dismiss"].exists)
      capture(app, "unsent-gone-\(swipes ? "swipe" : "button")")
      app.terminate()
      app.launch()
      XCTAssertTrue(app.buttons["composer.attach"].waitForExistence(timeout: 30))
      XCTAssertFalse(dismiss.waitForExistence(timeout: 3), "A dismissed message stays gone after a relaunch.")
      XCTAssertEqual(try audit().submits.count, 1)
      app.terminate()
    }
  }

  @MainActor func testCaptureTheStates() throws {
    for scheme in ["light", "dark"] {
      try scenario(["uploadDelay": 8])
      let app = open(scheme)
      app.buttons["composer.attach"].tap()
      XCTAssertTrue(app.buttons["Attach photo"].waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons["Choose file"].exists)
      capture(app, "menu-\(scheme)")
      app.buttons["Attach photo"].tap()
      pick(app, count: 3)
      XCTAssertTrue(app.descendants(matching: .any)["composer.attachment.uploading"].waitForExistence(timeout: 20))
      capture(app, "uploading-\(scheme)")
      let field = app.descendants(matching: .any)["composer.field"].firstMatch
      field.tap()
      field.typeText("Which of these can stay in the bathroom, and which should move to the kitchen window?")
      let ready = app.descendants(matching: .any).matching(identifier: "composer.attachment.ready")
      let all = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == 3"), object: ready)
      XCTAssertEqual(XCTWaiter.wait(for: [all], timeout: 60), .completed)
      capture(app, "three-\(scheme)")
      app.buttons["composer.send"].tap()
      XCTAssertTrue(reply(app).waitForExistence(timeout: 20))
      app.terminate()
      app.launch()
      XCTAssertTrue(app.descendants(matching: .any)["conversation.attachment"].firstMatch.waitForExistence(timeout: 20))
      sleep(3)
      capture(app, "sent-three-\(scheme)")
      app.terminate()
      try scenario(["working": true])
      let busy = open(scheme)
      busy.buttons["composer.attach"].tap()
      sleep(2)
      capture(busy, "working-menu-\(scheme)")
      busy.terminate()
    }
  }

  @MainActor private func open(_ scheme: String) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                           "--native-home-fixture-open", "bot:butler", "-appearance.colorScheme", scheme]
    app.launch()
    XCTAssertTrue(app.buttons["composer.attach"].waitForExistence(timeout: 30))
    return app
  }

  @MainActor private func reply(_ app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'That is a fern.'")).firstMatch
  }

  @MainActor private func choosePhoto(_ app: XCUIApplication) {
    app.buttons["composer.attach"].tap()
    let photo = app.buttons["Attach photo"]
    XCTAssertTrue(photo.waitForExistence(timeout: 5))
    photo.tap()
    pick(app, count: 1)
  }

  @MainActor private func pick(_ app: XCUIApplication, count: Int) {
    let photos = app.images.matching(NSPredicate(format: "identifier == 'PXGGridLayout-Info'"))
    XCTAssertTrue(photos.firstMatch.waitForExistence(timeout: 30))
    sleep(1)
    for index in 0..<count { photos.element(boundBy: index).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    let add = app.buttons["Add"].firstMatch
    XCTAssertTrue(add.waitForExistence(timeout: 5), app.debugDescription)
    add.tap()
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = app.screenshot()
    if let folder = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_ATTACHMENTS_OUTPUT"] {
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

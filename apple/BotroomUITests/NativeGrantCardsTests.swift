#if os(iOS)
import CryptoKit
import Foundation
import XCTest

final class NativeGrantCardsTests: XCTestCase {
  private static let password = "FIXTURE-not-a-real-secret-71"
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

  @MainActor func testAReadIsGrantedOnceEvenWhenTheReplyIsLost() throws {
    try scenario("grant-read", loseReply: true)
    let app = open()
    openSheet(app)
    XCTAssertEqual(row(app, "Bot"), "Bot, PA")
    XCTAssertEqual(row(app, "Crossing"), "Crossing, Read")
    XCTAssertEqual(row(app, "To"), "To, council.example.org")
    XCTAssertEqual(row(app, "Data"), "Data, Private data")
    XCTAssertTrue(app.buttons["grant.scope.bot"].isSelected && !app.buttons["grant.scope.account"].isSelected)
    XCTAssertTrue(app.buttons["grant.expiry.90d"].isSelected)
    XCTAssertFalse(app.buttons["grant.expiry.none"].exists, "A private read always expires.")
    tapIn(app, app.buttons["grant.expiry.30d"])
    XCTAssertEqual(try posts("/decision").count, 0, "Choosing sends nothing.")
    tapIn(app, app.buttons["grant.confirm"])
    XCTAssertEqual(recordLine(app).components(separatedBy: " · ").first, "You gave PA access to read from council.example.org for 30 days")
    let sent = try posts("/decision")
    XCTAssertEqual(sent.count, 1, "A lost reply is read back and never sent again.")
    XCTAssertEqual(Set(sent[0].keys), ["fingerprint", "decision", "remember", "grant", "expiry", "scope"])
    XCTAssertEqual(sent[0]["expiry"] as? String, "30d")
    XCTAssertEqual(sent[0]["scope"] as? String, "bot")
    capture(app, "grant-read-settled")
  }

  @MainActor func testASendShowsEveryBoundAndAllMyBotsIsADeliberateChoice() throws {
    try scenario("grant-send")
    let app = open()
    openSheet(app)
    XCTAssertEqual(row(app, "To"), "To, sam@example.com, forms.example.org")
    XCTAssertEqual(row(app, "Method"), "Method, POST")
    XCTAssertEqual(row(app, "Size"), "Size, At most 65,536 bytes")
    tapIn(app, app.buttons["grant.scope.account"])
    XCTAssertTrue(eventually { self.row(app, "Bot") == "Bot, All my bots" })
    tapIn(app, app.buttons["grant.confirm"])
    XCTAssertTrue(recordLine(app).hasPrefix("You gave PA access to send to sam@example.com, forms.example.org"))
    let sent = try posts("/decision")
    XCTAssertEqual(sent.map { $0["scope"] as? String }, ["account"])
    XCTAssertEqual(sent[0]["expiry"] as? String, "30d")
  }

  @MainActor func testAGrantOnlyCardGrantsOrIsDeclined() throws {
    try scenario("reach-pending")
    var app = open()
    XCTAssertTrue(app.buttons["card.grant"].waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertFalse(app.buttons["card.runOnce"].exists)
    openSheet(app)
    tapIn(app, app.buttons["grant.cancel"])
    XCTAssertTrue(gone(app.buttons["grant.confirm"]))
    XCTAssertEqual(try posts("/decision").count, 0)
    openSheet(app)
    tapIn(app, app.buttons["grant.confirm"])
    XCTAssertTrue(recordLine(app).hasPrefix("You gave PA access to read from council.example.org for 90 days"))
    XCTAssertEqual(try posts("/decision").map { $0["expiry"] as? String }, ["90d"])
    app.terminate()

    try scenario("reach-pending")
    app = open()
    let deny = app.buttons["card.dontAllow"]
    XCTAssertTrue(deny.waitForExistence(timeout: 20))
    tap(app, deny)
    XCTAssertTrue(recordLine(app).hasPrefix("You denied: reach council.example.org") || recordLine(app).hasPrefix("You denied: "))
    XCTAssertEqual(try posts("/decision").map { $0["decision"] as? String }, ["deny"])
  }

  @MainActor func testAnOfferThatMovedRefusesAndGrantsNothing() throws {
    try scenario("grant-public", changed: true)
    let app = open()
    openSheet(app)
    XCTAssertTrue(app.buttons["grant.expiry.none"].exists)
    tapIn(app, app.buttons["grant.confirm"])
    let notice = app.descendants(matching: .any)["card.notice"]
    XCTAssertTrue(notice.waitForExistence(timeout: 10))
    XCTAssertEqual(notice.label, "This approval changed since you opened it. Read it again, then decide.")
    XCTAssertTrue(gone(app.buttons["grant.confirm"]), "The sheet closes with the offer it described.")
    XCTAssertEqual(try posts("/decision").count, 1)
  }

  @MainActor func testAServerRefusalStaysInTheSheetAndCanBeRetried() throws {
    try scenario("grant-read", refuse: "This grant is no longer offered.")
    let app = open()
    openSheet(app)
    tapIn(app, app.buttons["grant.confirm"])
    let notice = app.staticTexts["grant.notice"]
    XCTAssertTrue(notice.waitForExistence(timeout: 10), app.debugDescription)
    XCTAssertEqual(notice.label, "This grant is no longer offered.")
    tapIn(app, app.buttons["grant.confirm"])
    XCTAssertTrue(recordLine(app).hasPrefix("You gave PA access"))
    XCTAssertEqual(try posts("/decision").count, 2)
  }

  @MainActor func testATaskPlanIsAnsweredOnceAndUndone() throws {
    try scenario("plan-pending", loseReply: true)
    var app = open()
    let go = app.buttons["card.goAhead"]
    XCTAssertTrue(go.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertFalse(app.buttons["card.openOnWeb"].exists)
    tap(app, go)
    XCTAssertTrue(recordLine(app).hasPrefix("You let PA send email to council@example.org for this task"))
    let sent = try posts("/decision")
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(Set(sent[0].keys), ["fingerprint", "decision"])
    app.terminate()

    try scenario("plan-granted")
    app = open()
    XCTAssertTrue(recordLine(app).hasSuffix("Undo"))
    pressLink(app, "Undo")
    XCTAssertTrue(eventually { self.recordLine(app).hasPrefix("You took back what PA could do for this task: send email to council@example.org") })
    XCTAssertEqual(try posts("/revoke").count, 1)
    app.terminate()

    try scenario("plan-pending")
    app = open()
    XCTAssertTrue(app.buttons["card.dontGoAhead"].waitForExistence(timeout: 20))
    tap(app, app.buttons["card.dontGoAhead"])
    XCTAssertTrue(recordLine(app).hasPrefix("You declined the plan: send email to council@example.org"))
    XCTAssertEqual(try posts("/decision").map { $0["decision"] as? String }, ["deny"])
  }

  @MainActor func testAGoalPlanCarriesItsEndAndLimitAndStops() throws {
    try scenario("goal-pending")
    let app = open()
    let go = app.buttons["card.goAhead"]
    XCTAssertTrue(go.waitForExistence(timeout: 20), app.debugDescription)
    tap(app, app.buttons["card.goal.until"])
    XCTAssertTrue(app.buttons["card.goal.until.14"].waitForExistence(timeout: 5))
    capture(app, "goal-choosing")
    tap(app, app.buttons["card.goal.until.14"])
    tap(app, app.buttons["card.goal.spend"])
    XCTAssertTrue(app.buttons["card.goal.spend.2000000"].waitForExistence(timeout: 5))
    tap(app, app.buttons["card.goal.spend.2000000"])
    XCTAssertEqual(app.buttons["card.goal.spend"].value as? String, "$2")
    tap(app, go)
    XCTAssertTrue(recordLine(app).contains("spending up to $2"), recordLine(app))
    let sent = try posts("/decision")
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(sent[0]["goal"] as? [String: Int], ["endsInDays": 14, "spendLimitMicros": 2_000_000])
    tap(app, app.buttons["card.goal.stop"])
    XCTAssertTrue(eventually { self.recordLine(app).hasPrefix("You stopped PA’s work on the council tax appeal") })
    XCTAssertEqual(try posts("/goal-1").map { $0["action"] as? String }, ["stop"])
  }

  @MainActor func testALostRaiseIsReadBackAndSentOnce() throws {
    try scenario("goal-limit", loseReply: true)
    let app = open()
    let raise = app.buttons["card.goal.raise"]
    XCTAssertTrue(raise.waitForExistence(timeout: 20))
    XCTAssertEqual(raise.label, "Allow $5 more")
    tap(app, raise)
    XCTAssertTrue(eventually { self.recordLine(app).contains("spending up to $10") })
    XCTAssertEqual(try posts("/goal-1").map { $0["action"] as? String }, ["raise"])
  }

  @MainActor func testAccessAndASecretFillAreEachAnsweredOnce() throws {
    for (name, shown) in [("access-pending", "Action, Write files"), ("budget-pending", "Before, 300 minutes a month"), ("fill-pending", "Site, council.example.org")] {
      try scenario(name)
      let app = open()
      let run = app.buttons["card.runOnce"]
      XCTAssertTrue(run.waitForExistence(timeout: 20), name)
      XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", shown)).firstMatch.exists, name)
      tap(app, run)
      XCTAssertTrue(gone(run), name)
      XCTAssertEqual(try posts("/decision").map { Set($0.keys) }, [["fingerprint", "decision"]], name)
      app.terminate()
    }
  }

  @MainActor func testANarrowingIsTypedAndSentOnce() throws {
    try scenario("narrow-pending")
    let app = open()
    let save = app.buttons["card.narrow"]
    XCTAssertTrue(save.waitForExistence(timeout: 20), app.debugDescription)
    tap(app, save)
    XCTAssertTrue(app.staticTexts["card.problem"].waitForExistence(timeout: 5))
    XCTAssertEqual(app.staticTexts["card.problem"].label, "Choose a computer folder and enter the path.")
    XCTAssertEqual(try posts("/narrow").count, 0)
    let workspace = app.textFields["card.narrow.workspace"]
    tap(app, workspace)
    workspace.typeText("household")
    XCTAssertEqual(app.textFields["card.narrow.folder"].value as? String, "council-tax")
    hideKeyboard(app)
    tap(app, save)
    XCTAssertTrue(recordLine(app).hasPrefix("You allowed: add this folder rule"))
    XCTAssertEqual(try posts("/narrow").map { [$0["workspaceId"] as? String, $0["path"] as? String] }, [["household", "council-tax"]])
  }

  @MainActor func testASecretIsTypedSentOnceAndLeavesNoTrace() throws {
    try scenario("credential-pending")
    let app = open()
    let save = app.buttons["card.credential.allow"]
    XCTAssertTrue(save.waitForExistence(timeout: 20), app.debugDescription)
    tap(app, save)
    XCTAssertEqual(app.staticTexts["card.problem"].label, "Enter user name.")
    XCTAssertEqual(try posts("/answer").count, 0)
    type(app)
    let secure = app.secureTextFields["card.credential.password"]
    XCTAssertFalse((secure.value as? String ?? "").contains("FIXTURE"), "An accessibility value never carries the secret.")
    XCTAssertFalse(app.debugDescription.contains(Self.password))
    capture(app, "credential-typed")
    hideKeyboard(app)
    tap(app, save)
    XCTAssertTrue(recordLine(app).hasPrefix("Saved to your vault: Council login"))
    let sent = try posts("/answer")
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(sent[0]["action"] as? String, "save")
    XCTAssertEqual(sent[0]["values"] as? [String: String], ["username": Self.hash("fixture-user"), "password": Self.hash(Self.password)])
    XCTAssertFalse(app.debugDescription.contains(Self.password))
  }

  @MainActor func testALostSecretThatDidNotLandIsTypedAgain() throws {
    try scenario("credential-pending", drop: true)
    let app = open()
    let save = app.buttons["card.credential.allow"]
    XCTAssertTrue(save.waitForExistence(timeout: 20))
    type(app)
    hideKeyboard(app)
    tap(app, save)
    let notice = app.descendants(matching: .any)["card.notice"]
    XCTAssertTrue(notice.waitForExistence(timeout: 10))
    XCTAssertEqual(notice.label, "That didn’t go through. Nothing was saved. Enter it again.")
    XCTAssertTrue(isEmpty(app.secureTextFields["card.credential.password"]))
    tap(app, save)
    XCTAssertEqual(app.staticTexts["card.problem"].label, "Enter user name.")
    XCTAssertEqual(try posts("/answer").count, 1)
    type(app)
    hideKeyboard(app)
    tap(app, save)
    XCTAssertTrue(recordLine(app).hasPrefix("Saved to your vault: Council login"))
    XCTAssertEqual(try posts("/answer").count, 2)
  }

  @MainActor func testALostReplyToASavedSecretIsReadBack() throws {
    try scenario("credential-pending", loseReply: true)
    let app = open()
    XCTAssertTrue(app.buttons["card.credential.allow"].waitForExistence(timeout: 20))
    type(app)
    hideKeyboard(app)
    tap(app, app.buttons["card.credential.allow"])
    XCTAssertTrue(recordLine(app).hasPrefix("Saved to your vault: Council login"))
    XCTAssertEqual(try posts("/answer").count, 1)
  }

  @MainActor func testLeavingTheAppClearsWhatWasTyped() throws {
    try scenario("credential-pending")
    let app = open()
    XCTAssertTrue(app.buttons["card.credential.allow"].waitForExistence(timeout: 20))
    type(app)
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10) || app.wait(for: .runningBackgroundSuspended, timeout: 10))
    app.activate()
    XCTAssertTrue(app.buttons["card.credential.allow"].waitForExistence(timeout: 20))
    XCTAssertTrue(eventually { self.isEmpty(app.secureTextFields["card.credential.password"]) && self.isEmpty(app.textFields["card.credential.username"]) })
    XCTAssertEqual(try posts("/answer").count, 0)
  }

  @MainActor func testASavedCredentialIsAllowedOnceAndARequestIsCancelledOnce() throws {
    try scenario("credential-grant")
    var app = open()
    let allow = app.buttons["card.credential.allow"]
    XCTAssertTrue(allow.waitForExistence(timeout: 20))
    XCTAssertEqual(allow.label, "Let PA use this")
    XCTAssertFalse(app.secureTextFields.firstMatch.exists)
    tap(app, allow)
    XCTAssertTrue(recordLine(app).hasPrefix("You let PA use Council login"))
    XCTAssertEqual(try posts("/answer").map { $0["action"] as? String }, ["allow"])
    XCTAssertNil(try posts("/answer")[0]["values"])
    app.terminate()

    try scenario("credential-pending")
    app = open()
    XCTAssertTrue(app.buttons["card.credential.cancel"].waitForExistence(timeout: 20))
    type(app)
    hideKeyboard(app)
    tap(app, app.buttons["card.credential.cancel"])
    XCTAssertTrue(recordLine(app).hasPrefix("You cancelled the request: Council login"))
    XCTAssertEqual(try posts("/answer").map { $0["action"] as? String }, ["cancel"])
    XCTAssertNil(try posts("/answer")[0]["values"])
  }

  @MainActor func testWhatTheAppCannotDescribeStillHandsOff() throws {
    for name in ["plan-unknown", "grant-unknown", "credential-unknown"] {
      try scenario(name)
      let app = open()
      XCTAssertTrue(app.buttons["card.openOnWeb"].waitForExistence(timeout: 20), name)
      XCTAssertFalse(app.buttons["card.goAhead"].exists || app.buttons["card.runOnce"].exists || app.buttons["card.grant"].exists || app.buttons["card.credential.allow"].exists, name)
      app.terminate()
    }
  }

  @MainActor func testCapturesEveryStateInBothThemes() throws {
    let names = ["plan-pending", "plan-late", "plan-granted", "goal-pending", "goal-limit", "access-pending", "budget-pending", "fill-pending", "narrow-pending", "reach-pending", "reach-granted",
                 "grant-read", "grant-send", "credential-pending", "credential-grant", "credential-saved"]
    for theme in ["light", "dark"] {
      for name in names {
        try scenario(name)
        let app = open(theme)
        let card = app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN {'card.record', 'card.policy-p-review', 'card.policy-p-shell', 'card.credential-k1'}")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20), name)
        Thread.sleep(forTimeInterval: 1)
        capture(app, "\(name)-\(theme)")
        app.swipeDown()
        Thread.sleep(forTimeInterval: 1)
        capture(app, "\(name)-top-\(theme)")
        app.swipeUp()
        if name.hasPrefix("grant-") || name == "reach-pending" {
          openSheet(app)
          Thread.sleep(forTimeInterval: 1)
          capture(app, "\(name)-sheet-\(theme)")
          app.swipeUp()
          Thread.sleep(forTimeInterval: 1)
          capture(app, "\(name)-sheet-end-\(theme)")
        }
        app.terminate()
      }
    }
  }

  @MainActor func testCapturesLargeText() throws {
    for name in ["plan-late", "goal-pending", "grant-send", "credential-pending", "access-pending"] {
      try scenario(name)
      let app = open("light", size: "UICTContentSizeCategoryAccessibilityXL")
      let button = app.buttons.matching(NSPredicate(format: "identifier IN {'card.goAhead', 'card.grant', 'card.credential.allow', 'card.runOnce'}")).firstMatch
      XCTAssertTrue(button.waitForExistence(timeout: 20), name)
      Thread.sleep(forTimeInterval: 1)
      capture(app, "\(name)-ax3")
      app.swipeDown()
      Thread.sleep(forTimeInterval: 1)
      capture(app, "\(name)-ax3-top")
      if name == "grant-send" {
        app.swipeUp()
        openSheet(app)
        Thread.sleep(forTimeInterval: 1)
        capture(app, "\(name)-ax3-sheet")
      }
      app.terminate()
    }
  }

  @MainActor private func openSheet(_ app: XCUIApplication) {
    let grant = app.buttons["card.grant"]
    XCTAssertTrue(grant.waitForExistence(timeout: 20), app.debugDescription)
    tap(app, grant)
    XCTAssertTrue(app.descendants(matching: .any)["trust.row.Bot"].waitForExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func row(_ app: XCUIApplication, _ name: String) -> String { app.descendants(matching: .any)["trust.row.\(name)"].label }

  @MainActor private func type(_ app: XCUIApplication) {
    let user = app.textFields["card.credential.username"]
    XCTAssertTrue(user.waitForExistence(timeout: 10), app.debugDescription)
    tap(app, user)
    user.typeText("fixture-user")
    XCTAssertTrue(inView(app, user), "The field stays in view above the keyboard.")
    let secure = app.secureTextFields["card.credential.password"]
    tap(app, secure)
    secure.typeText(Self.password)
    XCTAssertTrue(eventually { !self.isEmpty(secure) })
    XCTAssertTrue(inView(app, secure), "The field stays in view above the keyboard.")
  }

  @MainActor private func inView(_ app: XCUIApplication, _ field: XCUIElement) -> Bool {
    let keyboard = app.keyboards.firstMatch
    return field.isHittable && field.frame.minY > app.frame.minY + 100 && (!keyboard.exists || field.frame.maxY < keyboard.frame.minY)
  }

  @MainActor private func isEmpty(_ field: XCUIElement) -> Bool {
    let value = field.value as? String ?? ""
    return value.isEmpty || value == field.placeholderValue
  }

  @MainActor private func hideKeyboard(_ app: XCUIApplication) {
    guard app.keyboards.firstMatch.exists else { return }
    app.typeText("\n")
    _ = gone(app.keyboards.firstMatch)
  }

  @MainActor private func pressLink(_ app: XCUIApplication, _ words: String) {
    let link = app.links[words]
    if link.waitForExistence(timeout: 2) { link.tap(); return }
    let record = app.descendants(matching: .any)["card.record"]
    let action = record.links[words]
    if action.exists { action.tap(); return }
    record.tap()
  }

  @MainActor private func open(_ theme: String = "light", size: String? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                           "--native-home-fixture-open", "bot:pa", "-appearance.colorScheme", theme]
      + (size.map { ["-UIPreferredContentSizeCategoryName", $0] } ?? [])
    app.launch()
    return app
  }

  @MainActor private func reveal(_ app: XCUIApplication, _ element: XCUIElement) {
    let composer = app.descendants(matching: .any).matching(identifier: "composer.field").firstMatch
    for _ in 0..<8 {
      let frame = element.frame
      let top = app.frame.minY + 110
      let keyboard = app.keyboards.firstMatch
      let floor = keyboard.exists ? keyboard.frame.minY - 24 : app.frame.maxY - 110
      let bottom = composer.exists ? min(composer.frame.minY - 24, floor) : floor
      if frame.minY >= top, frame.maxY <= bottom { return }
      let up = frame.maxY > bottom
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: up ? 0.5 : 0.3))
      let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: up ? 0.3 : 0.5))
      from.press(forDuration: 0.05, thenDragTo: to)
    }
  }

  @MainActor private func tap(_ app: XCUIApplication, _ element: XCUIElement) {
    reveal(app, element)
    element.tap()
  }

  @MainActor private func tapIn(_ app: XCUIApplication, _ element: XCUIElement) {
    XCTAssertTrue(element.waitForExistence(timeout: 5), app.debugDescription)
    for _ in 0..<5 where !element.isHittable || element.frame.maxY > app.frame.maxY - 40 { app.swipeUp() }
    element.tap()
  }

  @MainActor private func recordLine(_ app: XCUIApplication) -> String {
    let record = app.descendants(matching: .any)["card.record"]
    return record.waitForExistence(timeout: 10) ? record.label : ""
  }

  @MainActor private func gone(_ element: XCUIElement) -> Bool {
    XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)], timeout: 10) == .completed
  }

  private static func hash(_ text: String) -> String { SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined() }

  private func scenario(_ name: String, changed: Bool = false, loseReply: Bool = false, drop: Bool = false, refuse: String = "") throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__scenario")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["name": name, "changed": changed, "loseReply": loseReply, "drop": drop, "refuse": refuse])
    let done = expectation(description: "scenario")
    URLSession.shared.dataTask(with: request) { _, _, _ in done.fulfill() }.resume()
    wait(for: [done], timeout: 10)
  }

  private func posts(_ suffix: String) throws -> [[String: Any]] {
    let rows = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: audit)) as? [[String: Any]])
    return rows.filter { ($0["path"] as? String)?.hasSuffix(suffix) == true }.compactMap { $0["body"] as? [String: Any] }
  }

  private func eventually(_ check: () throws -> Bool) -> Bool {
    for _ in 0..<50 {
      if (try? check()) == true { return true }
      Thread.sleep(forTimeInterval: 0.2)
    }
    return false
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

#if os(iOS)
import CryptoKit
import Foundation
import XCTest

final class NativeSafetyTests: XCTestCase {
  private static let value = "FIXTURE-not-a-real-secret-71"
  private var origin = ""
  private var output: URL?

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_SAFETY_CHECK"] == "1", let value = env["BOTROOM_NATIVE_SAFETY_ORIGIN"] else {
      throw XCTSkip("Requires the disposable Safety fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    output = env["BOTROOM_NATIVE_SAFETY_OUTPUT"].map { URL(filePath: $0) }
    continueAfterFailure = false
  }

  @MainActor func testAGrantIsRevokedOnceEvenWhenTheReplyIsLost() async throws {
    try await reset(["lose": 1])
    let app = settings("light", "settings.safety")
    reach(app.buttons["safety.revoke.cap-lights"], in: app).tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5), app.debugDescription)
    app.buttons["confirm.run"].tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Only this capability’s owner can revoke it.'")).firstMatch.waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "safety-refused")
    app.buttons["confirm.cancel"].tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForNonExistence(timeout: 10))
    let refused = try await posts()
    XCTAssertEqual(refused.count, 1)
    let revoke = reach(app.buttons["safety.revoke.cap-read"], in: app)
    XCTAssertEqual(revoke.label, "Revoke Planner read from council.example.org")
    revoke.tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5), app.debugDescription)
    app.buttons["confirm.run"].tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForNonExistence(timeout: 10))
    wait(app.staticTexts["profile.notice"], "label == 'Revoked · read from council.example.org'")
    XCTAssertTrue(app.buttons["safety.revoke.cap-read"].waitForNonExistence(timeout: 10))
    let sent = try await posts()
    XCTAssertEqual(sent.dropFirst().map { $0["path"] as? String }, ["/api/v1/trust/capabilities/cap-read/revoke"], "A lost reply is read back and never sent again.")
    let left = try await ids("capabilities")
    XCTAssertFalse(left.contains("cap-read"))
  }

  @MainActor func testADestinationIsAllowedWithEveryBoundShown() async throws {
    for theme in ["light", "dark"] {
      try await reset()
      let app = settings(theme, "settings.safety")
      capture(app, "safety-top-\(theme)")
      reach(app.buttons["safety.allow"], in: app).tap()
      let to = app.textFields["grant.to"]
      XCTAssertTrue(to.waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertEqual(element("trust.row.Method", in: app).label, "Method, GET, HEAD")
      XCTAssertTrue(app.buttons["grant.data.private"].isSelected && app.buttons["grant.scope.bot"].isSelected && app.buttons["grant.expiry.90d"].isSelected)
      XCTAssertFalse(app.buttons["grant.expiry.none"].exists, "A private read always ends.")
      to.tap()
      to.typeText("*.example.org\n")
      reach(app.buttons["grant.confirm"], in: app).tap()
      wait(app.staticTexts["grant.notice"], "label == 'Enter one exact host name, like api.github.com.'")
      let before = try await posts()
      XCTAssertEqual(before.count, 0)
      app.swipeDown()
      retype(to, "maps.example.com", in: app)
      capture(app, "grant-add-\(theme)")
      reach(app.buttons["grant.expiry.30d"], in: app).tap()
      capture(app, "grant-add-end-\(theme)")
      reach(app.buttons["grant.confirm"], in: app).tap()
      XCTAssertTrue(app.buttons["grant.confirm"].waitForNonExistence(timeout: 10))
      let made = try await posts()
      let body = try XCTUnwrap(made.first?["body"] as? [String: Any])
      XCTAssertEqual(Set(body.keys), ["botId", "sink", "scope", "dataClass", "expiresAt"])
      XCTAssertEqual(body["botId"] as? String, "planner")
      XCTAssertEqual(body["scope"] as? [String: [String]], ["hosts": ["maps.example.com"], "methods": ["GET", "HEAD"]])
      XCTAssertEqual(body["dataClass"] as? String, "private")
      _ = reach(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Read from maps.example.com'")).firstMatch, in: app)
      capture(app, "safety-allowed-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testAllMyBotsIsADeliberateChoiceAndAServerRefusalStaysInTheSheet() async throws {
    try await reset()
    let app = settings("dark", "settings.safety")
    reach(app.buttons["safety.allow"], in: app).tap()
    XCTAssertTrue(app.textFields["grant.to"].waitForExistence(timeout: 10))
    app.buttons["grant.crossing.net.send"].tap()
    XCTAssertTrue(eventually { app.descendants(matching: .any)["trust.row.Data"].label == "Data, Private data" })
    app.textFields["grant.to"].tap()
    app.textFields["grant.to"].typeText("sam@example.com\n")
    reach(app.buttons["grant.scope.account"], in: app).tap()
    reach(app.buttons["grant.confirm"], in: app).tap()
    wait(app.staticTexts["grant.notice"], "label == 'Only this bot’s owner can grant a capability.'")
    let sent = try await posts()
    XCTAssertEqual((sent.first?["body"] as? [String: Any])?["botId"] as? String, "*")
    XCTAssertEqual((sent.first?["body"] as? [String: Any])?["scope"] as? [String: [String]], ["recipients": ["sam@example.com"]])
    reach(app.buttons["grant.scope.bot"], in: app).tap()
    reach(app.buttons["grant.confirm"], in: app).tap()
    XCTAssertTrue(app.buttons["grant.confirm"].waitForNonExistence(timeout: 10))
  }

  @MainActor func testASecretIsAddedAndRemovedAndItsValueStaysNowhere() async throws {
    for theme in ["light", "dark"] {
      try await reset(theme == "light" ? ["lose": 1] : [:])
      let app = settings(theme, "settings.secrets")
      XCTAssertTrue(app.buttons["secrets.add"].waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertFalse(app.staticTexts["Firecrawl"].exists)
      capture(app, "secrets-\(theme)")
      app.buttons["secrets.add"].tap()
      let label = app.textFields["secret.label"]
      XCTAssertTrue(label.waitForExistence(timeout: 10))
      label.tap()
      label.typeText("Council tax key\n")
      XCTAssertEqual(app.textFields["secret.name"].value as? String, "council_tax_key")
      XCTAssertFalse(app.buttons["secret.save"].isEnabled)
      let secure = reach(app.secureTextFields["secret.value.value"], in: app)
      secure.tap()
      secure.typeText(Self.value + "\n")
      XCTAssertTrue(app.buttons["secret.save"].isEnabled)
      capture(app, "secret-add-\(theme)")
      let hosts = reach(app.textFields["secret.hosts"], in: app)
      hosts.tap()
      hosts.typeText("council.example.org\n")
      let planner = reach(app.switches["secret.bot.planner"], in: app)
      flip(planner)
      capture(app, "secret-add-end-\(theme)")
      app.buttons["secret.save"].tap()
      XCTAssertTrue(app.buttons["secret.save"].waitForNonExistence(timeout: 15), app.debugDescription)
      _ = reach(app.buttons["secrets.council_tax_key"], in: app)
      let sent = try await posts()
      XCTAssertEqual(sent.count, 1, "A lost reply is read back and never sent again.")
      let body = try XCTUnwrap(sent.first?["body"] as? [String: Any])
      XCTAssertEqual(body["values"] as? [String: String], ["value": Self.hash(Self.value)])
      XCTAssertEqual(body["botIds"] as? [String], ["planner"])
      XCTAssertEqual(body["allBots"] as? Bool, false)
      XCTAssertEqual(body["use"] as? [String: [String]], ["hosts": ["council.example.org"], "commands": []])

      menu(app.buttons["secrets.council_tax_key"], "Edit", in: app)
      XCTAssertTrue(app.switches["secret.bot.planner"].waitForExistence(timeout: 10))
      XCTAssertEqual(app.switches["secret.bot.planner"].value as? String, "1")
      flip(app.switches["secret.bot.notes"])
      capture(app, "secret-edit-\(theme)")
      app.buttons["secret.save"].tap()
      XCTAssertTrue(app.buttons["secret.save"].waitForNonExistence(timeout: 15))
      let edited = try await posts()
      XCTAssertEqual(((edited.last?["body"] as? [String: Any])?["botIds"] as? [String])?.sorted(), ["notes", "planner"])

      menu(app.buttons["secrets.council_tax_key"], "Edit", in: app)
      reach(app.buttons["secret.delete"], in: app).tap()
      XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5))
      XCTAssertEqual(app.buttons["confirm.cancel"].label, "Keep it")
      capture(app, "secret-delete-\(theme)")
      app.buttons["confirm.run"].tap()
      XCTAssertTrue(app.buttons["secrets.council_tax_key"].waitForNonExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.buttons["secrets.add"].waitForExistence(timeout: 10))
      let left = try await names("secrets")
      XCTAssertFalse(left.contains("council_tax_key"))
      app.terminate()
    }
  }

  @MainActor func testASecretFieldIsClearedWhenTheAppLeavesAndARefusalAsksForItAgain() async throws {
    try await reset(["refuse": "Give the secret a label of up to 80 characters."])
    let app = settings("light", "settings.secrets")
    app.buttons["secrets.add"].tap()
    let label = app.textFields["secret.label"]
    XCTAssertTrue(label.waitForExistence(timeout: 10))
    label.tap()
    label.typeText("Council tax key\n")
    let secure = reach(app.secureTextFields["secret.value.value"], in: app)
    secure.tap()
    secure.typeText(Self.value + "\n")
    XCTAssertTrue(app.buttons["secret.save"].isEnabled)
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
    app.activate()
    XCTAssertTrue(app.buttons["secret.save"].waitForExistence(timeout: 10))
    XCTAssertTrue(eventually { !app.buttons["secret.save"].isEnabled }, "The value is gone.")
    XCTAssertEqual(app.textFields["secret.name"].value as? String, "council_tax_key")
    secure.tap()
    secure.typeText(Self.value + "\n")
    app.buttons["secret.save"].tap()
    let problem = app.staticTexts["secret.problem"]
    for _ in 0..<6 where !problem.exists { app.swipeUp() }
    wait(problem, "label == 'Give the secret a label of up to 80 characters. Enter the value again.'")
    XCTAssertFalse(app.buttons["secret.save"].isEnabled)
  }

  @MainActor func testAStaleSecretIsNotOverwritten() async throws {
    try await reset()
    let app = settings("dark", "settings.secrets")
    menu(app.buttons["secrets.github_token"], "Edit", in: app)
    XCTAssertTrue(app.switches["secret.bot.notes"].waitForExistence(timeout: 10))
    flip(app.switches["secret.bot.notes"])
    try await post("/__change", ["secret": "github_token", "botIds": [String]()])
    app.buttons["secret.save"].tap()
    let problem = app.staticTexts["secret.problem"]
    for _ in 0..<6 where !problem.exists { app.swipeUp() }
    wait(problem, "label == 'This secret changed since you opened it. Read it again, then decide.'")
    let sent = try await posts()
    XCTAssertEqual(sent.count, 0)
  }

  @MainActor func testRulesAutoReviewAndFileAccess() async throws {
    try await reset()
    var app = settings("light", "settings.safety")
    let review = app.switches["safety.review"]
    XCTAssertTrue(review.waitForExistence(timeout: 10))
    flip(review)
    XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5))
    XCTAssertEqual(app.buttons["confirm.cancel"].label, "Keep it on")
    capture(app, "review-off")
    app.buttons["confirm.cancel"].tap()
    let none = try await posts()
    XCTAssertEqual(none.count, 0)
    flip(review)
    app.buttons["confirm.run"].tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForNonExistence(timeout: 10))
    XCTAssertTrue(eventually { review.value as? String == "0" })
    let off = try await posts()
    XCTAssertEqual(off.first?["body"] as? [String: Int], ["enabled": 0, "expectedRevision": 12])

    reach(app.buttons["safety.rule.new"], in: app).tap()
    let folder = app.textFields["rule.workspace"]
    XCTAssertTrue(folder.waitForExistence(timeout: 10))
    folder.tap()
    folder.typeText("household\n")
    app.textFields["rule.path"].tap()
    app.textFields["rule.path"].typeText("docs/*\n")
    app.buttons["rule.save"].tap()
    let problem = app.staticTexts["rule.problem"]
    for _ in 0..<4 where !problem.exists { app.swipeUp() }
    wait(problem, "label == 'Wildcards are not supported.'")
    app.textFields["rule.path"].tap()
    app.textFields["rule.path"].typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + "docs/report.txt\n")
    capture(app, "rule-new")
    app.buttons["rule.save"].tap()
    let result = app.staticTexts["rule.result"]
    for _ in 0..<4 where !result.exists { app.swipeUp() }
    wait(result, "label == 'Rule saved. Test it to see the decision bots get now.'")
    reach(app.buttons["rule.test"], in: app).tap()
    wait(result, "label BEGINSWITH 'Always ask: Default Ask'")
    capture(app, "rule-tested")
    let saved = try await posts()
    let body = try XCTUnwrap(saved.first { ($0["path"] as? String) == "/api/v1/policy/rules" }?["body"] as? [String: Any])
    XCTAssertEqual(body["expectedRevision"] as? Int, 13)
    XCTAssertEqual(body["rule"] as? [String: String], ["scope": "global", "action": "file_write", "decision": "ask", "workspaceId": "household", "path": "docs/report.txt"])
    app.buttons["Done"].firstMatch.tap()

    try await post("/__change", ["policy": true])
    XCTAssertTrue(app.buttons["rule.save"].waitForNonExistence(timeout: 10))
    menu(reach(app.buttons["safety.rule.rule-2"], in: app), "Remove", in: app)
    XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5))
    app.buttons["confirm.run"].tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForNonExistence(timeout: 10))
    let rules = try await ids("rules")
    XCTAssertFalse(rules.contains("rule-2"))
    let file = reach(app.buttons["safety.file.w1:planner:household:file_read"], in: app)
    file.tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5))
    XCTAssertEqual(app.buttons["confirm.cancel"].label, "Keep access")
    app.buttons["confirm.run"].tap()
    XCTAssertTrue(app.buttons["confirm.run"].waitForNonExistence(timeout: 10))
    XCTAssertTrue(file.waitForNonExistence(timeout: 10))
    app.terminate()

    try await reset(["owner": false])
    app = settings("dark", "settings.safety")
    XCTAssertTrue(app.switches["safety.review"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.switches["safety.review"].isEnabled)
    XCTAssertTrue(app.staticTexts["Only the workspace owner can change these."].exists)
    capture(app, "safety-member")
    reach(app.buttons["safety.rule.new"], in: app).tap()
    XCTAssertTrue(app.textFields["rule.workspace"].waitForExistence(timeout: 10))
    app.textFields["rule.workspace"].tap()
    app.textFields["rule.workspace"].typeText("household\n")
    app.textFields["rule.path"].tap()
    app.textFields["rule.path"].typeText("docs\n")
    app.buttons["rule.save"].tap()
    let denied = app.staticTexts["rule.problem"]
    for _ in 0..<4 where !denied.exists { app.swipeUp() }
    wait(denied, "label == 'Only the workspace owner can change rules for every bot or for bots you don’t own.'")
  }

  @MainActor func testAStaleRuleIsRefusedWithTheServersWords() async throws {
    try await reset()
    let app = settings("light", "settings.safety")
    menu(reach(app.buttons["safety.rule.rule-1"], in: app), "Edit", in: app)
    XCTAssertTrue(app.textFields["rule.path"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.textFields["rule.path"].value as? String, "council-tax")
    try await post("/__change", ["policy": true])
    app.buttons["rule.save"].tap()
    let problem = app.staticTexts["rule.problem"]
    for _ in 0..<4 where !problem.exists { app.swipeUp() }
    wait(problem, "label == 'Policy revision changed. Refresh before editing.'")
    let sent = try await posts()
    XCTAssertEqual(sent.count, 1)
  }

  @MainActor func testTheTrustTabDetailsAndAudit() async throws {
    for theme in ["light", "dark"] {
      try await reset(["nerd": true])
      var app = launch(theme, ["--native-home-fixture-open", "bot:planner"])
      openProfile(app)
      XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'profile.tab.'")).count, 6)
      let trust = app.buttons["profile.tab.trust"]
      if !trust.isHittable { app.buttons["profile.tab.work"].swipeLeft() }
      XCTAssertTrue(trust.isHittable, app.debugDescription)
      trust.tap()
      let evidence = reach(app.buttons["trust.evidence.private"], in: app)
      evidence.tap()
      wait(app.staticTexts["trust.evidence.private.words"], "label BEGINSWITH 'Read private data in 4 requests, last '")
      capture(app, "trust-\(theme)")
      reach(app.buttons["trust.revoke.cap-public"], in: app).tap()
      XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5), app.debugDescription)
      capture(app, "trust-revoke-confirm-\(theme)")
      app.buttons["confirm.run"].tap()
      XCTAssertTrue(app.buttons["confirm.run"].waitForNonExistence(timeout: 10))
      wait(app.staticTexts["profile.notice"], "label == 'Revoked · read from api.github.com'")
      capture(app, "trust-revoked-\(theme)")
      _ = reach(app.buttons["profile.permissions"], in: app)
      capture(app, "profile-safety-\(theme)")
      XCTAssertTrue(app.staticTexts["2 rules for this bot"].exists)
      reach(app.buttons["profile.permissions"], in: app).tap()
      XCTAssertTrue(app.buttons["permissions.new"].waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "permissions-\(theme)")
      app.buttons["permissions.done"].tap()
      XCTAssertTrue(app.staticTexts["3 items · outside content, not instructions"].waitForExistence(timeout: 10), app.debugDescription)
      reach(app.descendants(matching: .any)["trust.manage"].firstMatch, in: app).tap()
      XCTAssertTrue(app.switches["safety.review"].waitForExistence(timeout: 10))
      app.buttons["settings.place.done"].tap()
      app.terminate()

      app = settings(theme, "settings.safety")
      reach(app.buttons["safety.audit"], in: app).tap()
      XCTAssertTrue(app.staticTexts["Opened council.example.org"].firstMatch.waitForExistence(timeout: 10) || app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Opened council.example.org'")).firstMatch.exists, app.debugDescription)
      capture(app, "audit-\(theme)")
      reach(app.buttons["audit.undo.st-1"], in: app).tap()
      XCTAssertTrue(app.buttons["audit.undo.st-1"].waitForNonExistence(timeout: 10))
      app.terminate()
    }
  }

  @MainActor func testAlwaysAllowThisExactCommand() async throws {
    for theme in ["light", "dark"] {
      try await reset(theme == "light" ? ["card": "exact", "lose": 1] : ["card": "exact"])
      let app = launch(theme, ["--native-home-fixture-open", "bot:planner"])
      let always = app.buttons["card.always"]
      XCTAssertTrue(always.waitForExistence(timeout: 20), app.debugDescription)
      XCTAssertEqual(always.label, "Always allow this exact command for Planner")
      capture(app, "always-card-\(theme)")
      always.tap()
      XCTAssertTrue(app.buttons["always.confirm"].waitForExistence(timeout: 10))
      XCTAssertEqual(app.descendants(matching: .any)["trust.row.Where"].label, "Where, Every computer with Full access")
      XCTAssertTrue(app.staticTexts["Exactly this command"].exists)
      capture(app, "always-sheet-\(theme)")
      app.buttons["always.cancel"].tap()
      XCTAssertTrue(app.buttons["always.confirm"].waitForNonExistence(timeout: 10))
      let none = try await posts()
      XCTAssertEqual(none.count, 0)
      always.tap()
      XCTAssertTrue(app.buttons["always.confirm"].waitForExistence(timeout: 10))
      app.buttons["always.confirm"].tap()
      let record = app.descendants(matching: .any)["card.record"]
      wait(record, "label BEGINSWITH 'You always allowed: mxr search \"council tax\" --limit 20 · running'")
      let sent = try await posts()
      XCTAssertEqual(sent.count, 1)
      let body = try XCTUnwrap(sent.first?["body"] as? [String: Any])
      XCTAssertEqual(Set(body.keys), ["fingerprint", "decision", "remember"])
      capture(app, "always-record-\(theme)")
      let link = app.links["Manage in Settings → Safety"]
      if link.waitForExistence(timeout: 3) { link.tap() } else { record.tap() }
      XCTAssertTrue(app.switches["safety.review"].waitForExistence(timeout: 10), app.debugDescription)
      app.terminate()
    }
    try await reset(["card": "wide"])
    let app = launch("light", ["--native-home-fixture-open", "bot:planner"])
    XCTAssertTrue(app.buttons["card.openOnWeb"].waitForExistence(timeout: 20), "A rule wider than the command is never offered here.")
    XCTAssertFalse(app.buttons["card.always"].exists)
  }

  @MainActor func testEmptyUnavailableAndLargestText() async throws {
    try await reset(["empty": true])
    var app = settings("light", "settings.safety")
    _ = reach(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Nothing is allowed yet.'")).firstMatch, in: app)
    capture(app, "safety-empty")
    app.terminate()
    try await reset(["trustOff": true])
    app = settings("light", "settings.safety")
    _ = reach(app.buttons["safety.allowed.retry"], in: app)
    capture(app, "safety-unavailable")
    app.terminate()
    try await reset(["empty": true, "available": false])
    app = settings("dark", "settings.secrets")
    XCTAssertTrue(app.buttons["secrets.add"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["secrets.add"].isEnabled)
    capture(app, "secrets-unavailable")
    app.terminate()
    try await reset()
    app = launch("light", ["--native-home-fixture-settings", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    reach(app.buttons["settings.safety"], in: app).tap()
    XCTAssertTrue(app.switches["safety.review"].waitForExistence(timeout: 15))
    capture(app, "safety-ax")
    _ = reach(app.buttons["safety.revoke.cap-read"], in: app)
    capture(app, "safety-ax-grant")
  }

  @MainActor private func settings(_ theme: String, _ row: String) -> XCUIApplication {
    let app = launch(theme, ["--native-home-fixture-settings"])
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 20), app.debugDescription)
    let found = reach(app.buttons[row], in: app)
    XCTAssertTrue(found.exists, app.debugDescription)
    found.tap()
    return app
  }

  @MainActor private func launch(_ theme: String, _ extra: [String]) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func openProfile(_ app: XCUIApplication) {
    let header = app.buttons["conversation.header"]
    XCTAssertTrue(header.waitForExistence(timeout: 20), app.debugDescription)
    header.tap()
    XCTAssertTrue(app.buttons["profile.close"].waitForExistence(timeout: 10))
  }

  @MainActor private func menu(_ button: XCUIElement, _ label: String, in app: XCUIApplication) {
    XCTAssertTrue(button.waitForExistence(timeout: 10), app.debugDescription)
    button.tap()
    let item = app.buttons[label]
    XCTAssertTrue(item.waitForExistence(timeout: 5), app.debugDescription)
    item.tap()
  }

  @MainActor private func flip(_ toggle: XCUIElement) {
    XCTAssertTrue(toggle.waitForExistence(timeout: 10))
    let inner = toggle.switches.firstMatch
    if inner.exists { inner.tap() } else { toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap() }
  }

  @MainActor private func retype(_ field: XCUIElement, _ words: String, in app: XCUIApplication) {
    for _ in 0..<4 where !field.isHittable { app.swipeDown() }
    field.tap()
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 24) + words + "\n")
  }

  @MainActor private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    _ = found.waitForExistence(timeout: 20)
    return found
  }

  @MainActor private func reach(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    _ = element.waitForExistence(timeout: 3)
    for _ in 0..<18 {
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

  private func eventually(_ check: () -> Bool) -> Bool {
    for _ in 0..<50 {
      if check() { return true }
      Thread.sleep(forTimeInterval: 0.2)
    }
    return false
  }

  private static func hash(_ text: String) -> String { SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined() }

  @MainActor private func reset(_ options: [String: Any] = [:]) async throws { try await post("/__reset", options) }

  @MainActor private func post(_ path: String, _ body: [String: Any]) async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + path)))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    _ = try await URLSession.shared.data(for: request)
  }

  @MainActor private func posts() async throws -> [[String: Any]] {
    let rows = try await get("/__posts")
    return try XCTUnwrap(rows as? [[String: Any]])
  }

  @MainActor private func ids(_ key: String) async throws -> [String] { try await rows(key).compactMap { $0["id"] as? String } }
  @MainActor private func names(_ key: String) async throws -> [String] { try await rows(key).compactMap { $0["name"] as? String } }

  @MainActor private func rows(_ key: String) async throws -> [[String: Any]] {
    let found = try await get("/__state")
    let state = try XCTUnwrap(found as? [String: Any])
    return try XCTUnwrap(state[key] as? [[String: Any]])
  }

  @MainActor private func get(_ path: String) async throws -> Any? {
    let (data, _) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: origin + path)))
    return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])["data"]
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

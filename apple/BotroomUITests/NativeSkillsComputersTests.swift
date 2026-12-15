#if os(iOS)
import Foundation
import XCTest

final class NativeSkillsComputersTests: XCTestCase {
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_SETTINGS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_SETTINGS_ORIGIN"] else { throw XCTSkip("Requires web/e2e/fixture-server.mjs.") }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testASkillIsMadeChosenAndDeleted() async throws {
    for theme in ["light", "dark"] {
      let name = "Notes \(theme) \(UUID().uuidString.prefix(4).lowercased())"
      let slug = name.lowercased().replacingOccurrences(of: " ", with: "-")
      let app = launch(theme)
      openSkills(app)
      capture(app, "skills-\(theme)")
      let built = button("settings.skills.builtIn.write-clearly", in: app)
      built.tap()
      let on = toggle("settings.skill.enabled", in: app)
      on.switches.firstMatch.tap()
      wait(on, value: "0")
      capture(app, "skill-builtin-\(theme)")
      on.switches.firstMatch.tap()
      wait(on, value: "1")
      back(app)

      button("settings.skills.new", in: app).tap()
      type(name, into: "settings.skill.name", in: app)
      type("Use for notes.", into: "settings.skill.description", in: app)
      type("Step one.", into: "settings.skill.body", in: app)
      let save = button("settings.skill.save", in: app)
      capture(app, "skill-new-\(theme)")
      save.tap()
      let all = toggle("settings.skill.all", in: app)
      XCTAssertEqual(all.value as? String, "1")
      let bots = app.switches.matching(NSPredicate(format: "identifier BEGINSWITH 'settings.skill.bot.'"))
      scroll(to: bots.firstMatch, in: app)
      bots.firstMatch.switches.firstMatch.tap()
      wait(bots.firstMatch, value: "0")
      capture(app, "skill-own-\(theme)")
      button("settings.skill.delete", in: app).tap()
      XCTAssertTrue(app.staticTexts["\(name) deleted"].waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "skills-deleted-\(theme)")
      app.buttons["profile.undo"].tap()
      XCTAssertTrue(app.staticTexts["\(name) restored"].waitForExistence(timeout: 10))
      let row = top("settings.skills.mine.\(slug)", in: app)
      XCTAssertTrue(row.label.contains("On, except some bots"), row.label)
      app.terminate()
    }
  }

  @MainActor func testAPastedSkillIsReadBeforeItIsAdded() async throws {
    let app = launch("light")
    openSkills(app)
    button("settings.skills.import", in: app).tap()
    type("---\nname: Pasted \(UUID().uuidString.prefix(4))\ndescription: Use when pasted.\nlicense: MIT\n---\n\nDo it.", into: "settings.skill.import.paste", in: app)
    capture(app, "skill-import")
    button("settings.skill.import.read", in: app).tap()
    XCTAssertTrue(app.staticTexts["When to use it"].waitForExistence(timeout: 10) || app.staticTexts["WHEN TO USE IT"].exists, app.debugDescription)
    button("settings.skill.save", in: app).tap()
    XCTAssertTrue(toggle("settings.skill.all", in: app).exists)
  }

  @MainActor func testAnAppIsConnectedCheckedAndRemoved() async throws {
    for theme in ["light", "dark"] {
      let app = launch(theme)
      open("settings.tools", title: "Tools", in: app)
      button("settings.tools.apps", in: app).tap()
      let connect = button("settings.apps.connect.github", in: app)
      capture(app, "apps-\(theme)")
      connect.tap()
      let check = match("settings.apps.check.", in: app)
      XCTAssertTrue(check.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "apps-waiting-\(theme)")
      let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
      let refuse = springboard.buttons["Cancel"].firstMatch
      let inApp = app.buttons["Cancel"].firstMatch
      let go = match("settings.apps.continue.", in: app)
      XCTAssertTrue(go.exists)
      var asked = refuse.waitForExistence(timeout: 3)
      if !asked {
        scroll(to: go, in: app)
        go.tap()
        asked = refuse.waitForExistence(timeout: 10)
      }
      capture(springboard, "apps-session-\(theme)")
      XCTAssertTrue(asked || inApp.exists, "The system's session did not ask.")
      (asked ? refuse : inApp).tap()
      let remove = match("settings.apps.remove.", in: app)
      XCTAssertTrue(remove.waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'octo-fixture'")).firstMatch.exists)
      capture(app, "apps-connected-\(theme)")
      scroll(to: remove, in: app)
      remove.tap()
      XCTAssertTrue(app.alerts["Remove octo-fixture?"].waitForExistence(timeout: 5))
      app.alerts.buttons["Remove account"].tap()
      XCTAssertTrue(app.staticTexts["Removed. Your bots can no longer use it."].waitForExistence(timeout: 10), app.debugDescription)

      top("settings.apps.choose.googlesuper", in: app).tap()
      XCTAssertTrue(app.buttons["settings.apps.google.continue"].isEnabled)
      toggle("settings.apps.google.gmail", in: app).switches.firstMatch.tap()
      XCTAssertTrue(app.buttons["settings.apps.google.continue"].isEnabled)
      capture(app, "apps-google-\(theme)")
      app.buttons["panelSheet.cancel"].tap()
      app.terminate()
    }
  }

  @MainActor func testAComputerIsAddedWithItsLiveSteps() async throws {
    let workspace = try await Self.get(origin, "/api/v1/workspace?transcript=none")
    let workers = try XCTUnwrap(workspace["workers"] as? [[String: Any]])
    let machine = try XCTUnwrap(workers.first { $0["name"] as? String == "MacBook MacBook" }?["id"] as? String)
    for theme in ["light", "dark"] {
      let app = launch(theme)
      open("settings.computers", title: "Computers", in: app)
      let tool = app.switches["settings.computers.tool.\(machine).ms-todo"]
      scroll(to: tool, in: app)
      capture(app, "computers-\(theme)")
      let was = tool.value as? String ?? ""
      tool.switches.firstMatch.tap()
      wait(tool, value: was == "1" ? "0" : "1")
      XCTAssertTrue(app.buttons["profile.undo"].waitForExistence(timeout: 10))
      capture(app, "computers-tool-\(theme)")
      app.buttons["profile.undo"].tap()
      wait(tool, value: was)

      let add = top("settings.computers.add", in: app)
      add.tap()
      capture(app, "computer-purpose-\(theme)")
      button("settings.computer.next", in: app).tap()
      type("projects", into: "settings.service.folders", in: app)
      capture(app, "computer-things-\(theme)")
      button("settings.computer.next", in: app).tap()
      capture(app, "computer-bots-\(theme)")
      button("settings.computer.next", in: app).tap()
      let command = app.staticTexts["settings.computer.command"]
      XCTAssertTrue(command.waitForExistence(timeout: 10), app.debugDescription)
      let words = (command.value as? String).flatMap { $0.isEmpty ? nil : $0 } ?? command.label
      capture(app, "computer-command-\(theme)")
      let code = try Self.newestCode(words)
      try await Self.post(origin, "/api/worker/enroll/progress", ["code": code, "step": ["id": "code", "status": "done"]])
      try await Self.post(origin, "/api/worker/enroll/progress", ["code": code, "step": ["id": "checks", "status": "failed", "detail": "Node.js is missing.", "fix": "Run: brew install node"]])
      let fix = app.staticTexts["Run: brew install node"]
      scroll(to: fix, in: app)
      capture(app, "computer-steps-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testRevokingAsksFirst() async throws {
    let app = launch("light")
    open("settings.computers", title: "Computers", in: app)
    let revoke = match("settings.computers.revoke.", in: app)
    _ = revoke.waitForExistence(timeout: 10)
    scroll(to: revoke, in: app)
    revoke.tap()
    let ask = app.alerts.firstMatch
    XCTAssertTrue(ask.waitForExistence(timeout: 5) && ask.label.hasPrefix("Revoke "), app.debugDescription)
    capture(app, "computer-revoke")
    ask.buttons["Keep it"].tap()
    let access = match("settings.computers.access.", in: app)
    reachTop(access, in: app)
    access.tap()
    app.buttons["Full access"].firstMatch.tap()
    let widen = app.alerts.firstMatch
    XCTAssertTrue(widen.waitForExistence(timeout: 5) && widen.label.hasPrefix("Give bots full access to "), app.debugDescription)
    capture(app, "computer-full-access")
    widen.buttons["Keep current access"].tap()
  }

  @MainActor func testTheDoctorShowsItsCasesAndItsSettings() async throws {
    try await Self.failAReply(origin)
    for theme in ["light", "dark"] {
      let app = launch(theme)
      open("settings.doctor", title: "Doctor", in: app)
      button("doctor.run", in: app).tap()
      XCTAssertTrue(app.buttons["Checking…"].waitForExistence(timeout: 5), app.debugDescription)
      let enabled = toggle("doctor.enabled", in: app)
      enabled.switches.firstMatch.tap()
      wait(enabled, value: "0")
      enabled.switches.firstMatch.tap()
      wait(enabled, value: "1")
      capture(app, "doctor-\(theme)")
      let item = match("doctor.case.", in: app)
      scroll(to: item, in: app)
      capture(app, "doctor-cases-\(theme)")
      item.tap()
      XCTAssertTrue(app.descendants(matching: .any)["doctor.case.line"].waitForExistence(timeout: 10))
      let open = app.buttons["doctor.case.open"]
      XCTAssertTrue(open.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "doctor-case-\(theme)")
      open.tap()
      XCTAssertTrue(app.textViews["composer.field"].waitForExistence(timeout: 15) || app.descendants(matching: .any)["composer.attach"].waitForExistence(timeout: 10), app.debugDescription)
      app.terminate()
    }
  }

  @MainActor func testATokenIsShownOnce() async throws {
    try await Self.post(origin, "/api/v1/settings/view", ["nerdView": true])
    for theme in ["light", "dark"] {
      let app = launch(theme)
      open("settings.advanced", title: "Advanced", in: app)
      capture(app, "advanced-\(theme)")
      button("settings.tokens.new", in: app).tap()
      let field = app.secureTextFields["settings.service.password"]
      XCTAssertTrue(field.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "token-sign-in-\(theme)")
      field.tap()
      field.typeText("wrong password")
      app.buttons["settings.token.signIn"].tap()
      XCTAssertTrue(app.staticTexts["Invalid email or password"].waitForExistence(timeout: 10), app.debugDescription)
      field.tap()
      field.typeText("correct horse battery")
      app.buttons["settings.token.signIn"].tap()
      type("Script \(theme)", into: "settings.service.tokenName", in: app)
      capture(app, "token-new-\(theme)")
      button("settings.token.make", in: app).tap()
      let value = app.descendants(matching: .any)["settings.token.value"]
      XCTAssertTrue(value.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "token-made-\(theme)")
      app.buttons["settings.token.done"].tap()
      let revoke = button("settings.tokens.revoke.Script \(theme)", in: app)
      XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'brt_'")).firstMatch.exists)
      capture(app, "tokens-\(theme)")
      revoke.tap()
      XCTAssertTrue(app.buttons["confirm.run"].waitForExistence(timeout: 5), app.debugDescription)
      capture(app, "token-revoke-confirm-\(theme)")
      app.buttons["confirm.run"].tap()
      XCTAssertTrue(app.buttons["confirm.run"].waitForNonExistence(timeout: 10))
      XCTAssertTrue(app.staticTexts["No tokens yet"].waitForExistence(timeout: 10), app.debugDescription)
      app.terminate()
    }
  }

  @MainActor func testServicesAndConnectionOpen() async throws {
    for theme in ["light", "dark"] {
      let app = launch(theme)
      open("settings.services", title: "Services & technology", in: app)
      XCTAssertTrue(app.textFields["settings.service.filter"].waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "services-\(theme)")
      type("sqlite", into: "settings.service.filter", in: app)
      XCTAssertTrue(app.staticTexts["No service matches “sqlite”."].waitForExistence(timeout: 5), app.debugDescription)
      back(app)
      let connection = top("settings.connection", in: app)
      connection.tap()
      XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Server origin'")).firstMatch.waitForExistence(timeout: 10))
      capture(app, "connection-\(theme)")
      app.terminate()
    }
  }

  @MainActor func testSearchOpensTheScreens() async throws {
    let app = launch("light")
    let search = app.buttons["home.search"]
    XCTAssertTrue(search.waitForExistence(timeout: 30))
    search.tap()
    let field = app.textFields["search.field"]
    XCTAssertTrue(field.waitForExistence(timeout: 10), app.debugDescription)
    field.tap()
    field.typeText("doctor")
    let action = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Open doctor'")).firstMatch
    XCTAssertTrue(action.waitForExistence(timeout: 15), app.debugDescription)
    action.tap()
    XCTAssertTrue(app.navigationBars["Doctor"].waitForExistence(timeout: 10))
    app.buttons["settings.place.done"].tap()
  }

  @MainActor func testLargestTextKeepsEveryControlReachable() async throws {
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    open("settings.computers", title: "Computers", in: app)
    capture(app, "computers-ax")
    let revoke = match("settings.computers.revoke.", in: app)
    _ = revoke.waitForExistence(timeout: 10)
    scroll(to: revoke, in: app)
    capture(app, "computers-ax-actions")
    let add = top("settings.computers.add", in: app)
    add.tap()
    scroll(to: button("settings.computer.next", in: app, hit: false), in: app)
    capture(app, "computer-purpose-ax")
    back(app)
    back(app)
    open("settings.doctor", title: "Doctor", in: app, fromRoster: false)
    capture(app, "doctor-ax")
    scroll(to: button("doctor.filter", in: app, hit: false), in: app)
    app.terminate()
    let again = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    openSkills(again)
    scroll(to: button("settings.skills.builtIn.write-clearly", in: again, hit: false), in: again)
    capture(again, "skills-ax")
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", "fixture-owner", "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func open(_ row: String, title: String, in app: XCUIApplication, fromRoster: Bool = true) {
    if fromRoster {
      let account = app.buttons["home.accountRow"]
      XCTAssertTrue(account.waitForExistence(timeout: 30))
      account.tap()
    }
    let found = button(row, in: app, hit: false)
    scroll(to: found, in: app)
    found.tap()
    XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 10), app.debugDescription)
  }

  @MainActor private func openSkills(_ app: XCUIApplication) {
    open("settings.tools", title: "Tools", in: app)
    button("settings.tools.skills", in: app).tap()
    XCTAssertTrue(app.navigationBars["Skills"].waitForExistence(timeout: 10))
  }

  @MainActor private func match(_ prefix: String, in app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", prefix)).firstMatch
  }

  @MainActor private func button(_ id: String, in app: XCUIApplication, hit: Bool = true) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    if !found.waitForExistence(timeout: 3) || (hit && !found.isHittable) { scroll(to: found, in: app) }
    XCTAssertTrue(found.waitForExistence(timeout: 15), "\(id)\n\(app.debugDescription)")
    if hit {
      let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: found)
      XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 10), .completed, id)
    }
    return found
  }

  @MainActor private func top(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let found = app.descendants(matching: .any).matching(identifier: id).firstMatch
    reachTop(found, in: app)
    XCTAssertTrue(found.exists, "\(id)\n\(app.debugDescription)")
    return found
  }

  @MainActor private func toggle(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let found = app.switches[id]
    _ = found.waitForExistence(timeout: 10)
    scroll(to: found, in: app)
    return found
  }

  @MainActor private func scroll(to element: XCUIElement, in app: XCUIApplication) {
    for _ in 0..<30 {
      if element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 30 { break }
      drag(app, from: 0.52, to: 0.16)
    }
    XCTAssertTrue(element.exists, app.debugDescription)
  }

  @MainActor private func drag(_ app: XCUIApplication, from: CGFloat, to: CGFloat) {
    let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: from))
    start.press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: to)), withVelocity: .fast, thenHoldForDuration: 0.1)
  }

  @MainActor private func reachTop(_ element: XCUIElement, in app: XCUIApplication) {
    _ = element.waitForExistence(timeout: 3)
    let bar = app.navigationBars.firstMatch
    for _ in 0..<24 {
      if element.exists && element.isHittable && element.frame.minY > bar.frame.maxY { break }
      drag(app, from: 0.25, to: 0.75)
    }
  }

  @MainActor private func type(_ text: String, into id: String, in app: XCUIApplication) {
    let field = app.descendants(matching: .any).matching(identifier: id).firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10), "\(id)\n\(app.debugDescription)")
    if !field.isHittable { scroll(to: field, in: app) }
    field.tap()
    field.typeText(text)
  }

  @MainActor private func wait(_ element: XCUIElement, value: String) {
    let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@ AND isEnabled == true", value), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 10), .completed, element.debugDescription)
  }

  @MainActor private func back(_ app: XCUIApplication) {
    let button = app.navigationBars.buttons.matching(identifier: "BackButton").firstMatch
    if button.waitForExistence(timeout: 5) { button.tap() } else { app.navigationBars.buttons.firstMatch.tap() }
  }

  private static func newestCode(_ words: String) throws -> String {
    let code = try XCTUnwrap(words.split(separator: " ").last.map(String.init))
    XCTAssertTrue(words.hasPrefix("curl -fsSL http://") && words.contains("/install/computer.sh | sh -s -- ") && code.count >= 16, "The command on screen: \(words.prefix(60))")
    return code
  }

  private static func request(_ origin: String, _ path: String, _ body: [String: Any], timeout: TimeInterval = 60) throws -> URLRequest {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + path)))
    request.timeoutInterval = timeout
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue("botroom.session_token=fixture", forHTTPHeaderField: "Cookie")
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    return request
  }

  private static func post(_ origin: String, _ path: String, _ body: [String: Any]) async throws {
    let (data, reply) = try await URLSession.shared.data(for: request(origin, path, body))
    let status = (reply as? HTTPURLResponse)?.statusCode ?? 0
    XCTAssertTrue((200..<300).contains(status), "\(path): \(status) \(String(decoding: data, as: UTF8.self))")
  }

  private static func get(_ origin: String, _ path: String) async throws -> [String: Any] {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + path)))
    request.setValue("botroom.session_token=fixture", forHTTPHeaderField: "Cookie")
    let (data, _) = try await URLSession.shared.data(for: request)
    return try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["data"] as? [String: Any])
  }

  private static func failAReply(_ origin: String) async throws {
    if let cases = try await Self.get(origin, "/api/v1/doctor")["cases"] as? [Any], !cases.isEmpty { return }
    let workspace = try await Self.get(origin, "/api/v1/workspace?transcript=none")
    let chats = try XCTUnwrap(workspace["chats"] as? [[String: Any]])
    let bots = try XCTUnwrap(workspace["bots"] as? [[String: Any]])
    let first = try XCTUnwrap(bots.first { $0["name"] as? String == "Researcher" }?["id"] as? String)
    let chat = try XCTUnwrap(chats.first { $0["botId"] as? String == first }?["id"] as? String)
    try await Self.post(origin, "/api/v1/chats/\(chat)/messages", ["operationId": UUID().uuidString.lowercased(), "text": "Plan week"])
    try await Task.sleep(for: .seconds(6))
    _ = try? await URLSession.shared.data(for: request(origin, "/api/v1/doctor/run", [:], timeout: 8))
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

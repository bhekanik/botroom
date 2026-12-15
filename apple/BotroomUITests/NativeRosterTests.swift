import Foundation
import XCTest

extension XCUIApplication {
  @MainActor func launchRosterFixture() {
    launch()
    #if os(iOS)
    let roster = descendants(matching: .any)["roster"]
    if !roster.waitForExistence(timeout: 3), textFields["welcome.address"].exists {
      terminate()
      launch()
    }
    #endif
  }
}

final class NativeRosterTests: XCTestCase {
  @MainActor func testPinsLeadTheServerOrderAndRowsKeepTheirDraft() async throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_ROSTER_CHECK"] == "1" else { throw XCTSkip("Requires the disposable roster fixture.") }
    let origin = try XCTUnwrap(env["BOTROOM_NATIVE_ROSTER_ORIGIN"])
    let url = try XCTUnwrap(URL(string: origin))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    continueAfterFailure = false
    let app = XCUIApplication()
    defer { app.terminate() }
    let initial = try await Self.bots(at: url)
    XCTAssertFalse(initial.contains { $0.pinned }, "Start from a fresh disposable fixture.")

    for theme in ["light", "dark"] {
      app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                             "-appearance.colorScheme", theme, "-AppleKeyboardUIMode", "3"]
      app.launchRosterFixture()
      let roster = app.descendants(matching: .any)["roster"]
      #if os(macOS)
      app.typeKey("0", modifierFlags: .command)
      #endif
      XCTAssertTrue(roster.waitForExistence(timeout: 15))
      let names = try await Self.bots(at: url).map(\.name)
      try await waitForOrder(app, url: url)
      XCTAssertFalse(app.staticTexts["Pinned"].exists, "No Pinned heading without pins.")
      capture(app, "roster-\(theme)")

      let words = "Keep this while the list moves."
      press(row(app, "DevBot"))
      let composer = app.descendants(matching: .any)["composer.field"]
      XCTAssertTrue(composer.waitForExistence(timeout: 10))
      press(composer)
      composer.typeText(words)
      #if os(iOS)
      app.navigationBars.buttons.element(boundBy: 0).tap()
      XCTAssertTrue(row(app, "InvestBot").waitForExistence(timeout: 10))
      #endif

      choose("Pin to top", on: row(app, "InvestBot"), app: app)
      try await waitForOrder(app, url: url, startsWith: ["InvestBot"])
      XCTAssertTrue(app.staticTexts["Pinned"].exists)
      XCTAssertTrue(app.staticTexts["Recent"].exists)

      try await Self.setPin("PA", true, at: url)
      try await waitForOrder(app, url: url, startsWith: ["InvestBot", "PA"])
      XCTAssertTrue(spoken(app, "InvestBot").contains("Pinned"), row(app, "InvestBot").debugDescription)
      try await assertDots(app, url: url)
      capture(app, "roster-pinned-\(theme)")

      #if os(macOS)
      row(app, "ButlerBot").rightClick()
      XCTAssertTrue(app.menuItems["Pin to top"].waitForExistence(timeout: 5))
      let held = try visibleOrder(app, names: Set(names))
      try await Self.setPin("BudgetBot", true, at: url)
      try await Task.sleep(for: .seconds(2))
      XCTAssertEqual(try visibleOrder(app, names: Set(names)), held, "Rows moved under an open menu.")
      app.typeKey(.escape, modifierFlags: [])
      try await waitForOrder(app, url: url, startsWith: ["InvestBot", "PA", "BudgetBot"])
      try await Self.setPin("BudgetBot", false, at: url)
      #endif

      #if os(iOS)
      press(row(app, "DevBot"))
      XCTAssertTrue(composer.waitForExistence(timeout: 10))
      #endif
      XCTAssertEqual(composer.value as? String, words)
      #if os(iOS)
      app.navigationBars.buttons.element(boundBy: 0).tap()
      XCTAssertTrue(row(app, "InvestBot").waitForExistence(timeout: 10))
      #endif

      #if os(iOS)
      let first = row(app, "InvestBot").frame
      let second = row(app, "PA").frame
      if app.frame.width >= 360 {
        XCTAssertEqual(first.minY, second.minY, accuracy: 1)
        XCTAssertLessThanOrEqual(first.maxX, second.minX)
      }
      for name in ["InvestBot", "PA"] {
        press(row(app, name))
        let header = app.buttons["conversation.header"]
        XCTAssertTrue(header.waitForExistence(timeout: 10))
        XCTAssertEqual(header.label, name)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(row(app, name).waitForExistence(timeout: 10))
      }
      #endif

      choose("Unpin", on: row(app, "InvestBot"), app: app)
      try await Self.setPin("PA", false, at: url)
      try await waitForOrder(app, url: url)
      let restored = try await Self.bots(at: url).map(\.name)
      XCTAssertEqual(restored, names, "Unpinning returns both bots to message order.")
      XCTAssertTrue(app.staticTexts["Pinned"].waitForNonExistence(timeout: 5))
      capture(app, "roster-unpinned-\(theme)")
      app.terminate()
    }
  }

  @MainActor private func row(_ app: XCUIApplication, _ name: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: "roster.\(name)").firstMatch
  }

  @MainActor private func spoken(_ app: XCUIApplication, _ name: String) -> String {
    let element = row(app, name)
    return element.label.isEmpty ? element.value as? String ?? "" : element.label
  }

  @MainActor private func choose(_ item: String, on row: XCUIElement, app: XCUIApplication) {
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    #if os(macOS)
    row.rightClick()
    let choice = app.menuItems[item]
    #else
    row.press(forDuration: 1)
    let choice = app.buttons[item]
    #endif
    XCTAssertTrue(choice.waitForExistence(timeout: 5), app.debugDescription)
    press(choice)
  }

  @MainActor private func press(_ element: XCUIElement) {
    #if os(macOS)
    element.click()
    #else
    element.tap()
    #endif
  }

  @MainActor private func waitForOrder(_ app: XCUIApplication, url: URL, startsWith prefix: [String] = []) async throws {
    let end = ContinuousClock.now.advanced(by: .seconds(10))
    var shown: [String] = [], expected: [String] = []
    while ContinuousClock.now < end {
      expected = try await Self.bots(at: url).map(\.name)
      shown = try visibleOrder(app, names: Set(expected))
      let wanted = expected.filter(Set(shown).contains)
      if !shown.isEmpty, shown == wanted, shown.starts(with: prefix), expected.starts(with: prefix) { return }
      try await Task.sleep(for: .milliseconds(250))
    }
    XCTFail("Roster order \(shown) does not match the server's \(expected) starting with \(prefix).")
  }

  @MainActor private func visibleOrder(_ app: XCUIApplication, names: Set<String>) throws -> [String] {
    var positions: [String: CGPoint] = [:]
    func walk(_ node: any XCUIElementSnapshot) {
      if node.identifier.hasPrefix("roster.") {
        let name = String(node.identifier.dropFirst("roster.".count))
        if names.contains(name), !node.frame.isEmpty {
          let point = node.frame.origin
          if let old = positions[name] {
            if (point.y, point.x) < (old.y, old.x) { positions[name] = point }
          } else {
            positions[name] = point
          }
        }
      }
      for child in node.children { walk(child) }
    }
    walk(try app.snapshot())
    return positions.sorted { ($0.value.y, $0.value.x) < ($1.value.y, $1.value.x) }.map(\.key)
  }

  @MainActor private func assertDots(_ app: XCUIApplication, url: URL) async throws {
    let labels = ["reply": "New reply", "input": "Needs your input", "approval": "Needs your approval", "failure": "Could not finish"]
    let bots = try await Self.bots(at: url)
    let shown = Set(try visibleOrder(app, names: Set(bots.map(\.name))))
    XCTAssertGreaterThan(shown.count, 3)
    var kinds = Set<String>()
    for bot in bots where shown.contains(bot.name) {
      var words = spoken(app, bot.name)
      var label = bot.waitingLabel
      let end = ContinuousClock.now.advanced(by: .seconds(10))
      while bot.signal == "failure", let waiting = label, !words.hasSuffix(", \(waiting)"), ContinuousClock.now < end {
        try await Task.sleep(for: .milliseconds(250))
        let current = try await Self.bots(at: url).first { $0.id == bot.id }
        guard current?.signal == bot.signal, let updated = current?.waitingLabel else { break }
        label = updated
        words = spoken(app, bot.name)
      }
      XCTAssertFalse(words.isEmpty, row(app, bot.name).debugDescription)
      var remaining = words
      if let waiting = label {
        XCTAssertFalse(waiting.isEmpty)
        XCTAssertTrue(words.hasSuffix(", \(waiting)"), "\(bot.name) expected \(waiting), heard \(words)")
        let parts = words.components(separatedBy: waiting)
        XCTAssertEqual(parts.count - 1, 1, "\(bot.name): \(words)")
        remaining = parts.joined()
      }
      for (kind, phrase) in labels {
        let expected = bot.waitingLabel == nil && bot.signal == kind ? 1 : 0
        XCTAssertEqual(remaining.components(separatedBy: phrase).count - 1, expected, "\(bot.name): \(words)")
      }
      if let signal = bot.signal { kinds.insert(signal) }
    }
    XCTAssertGreaterThanOrEqual(kinds.count, 2, "The fixture should show more than one kind of dot.")
  }

  private struct Bot {
    let id: String
    let name: String
    let pinned: Bool
    let revision: Int
    let signal: String?
    let waitingLabel: String?
  }

  private static func bots(at origin: URL) async throws -> [Bot] {
    let (data, _) = try await URLSession.shared.data(for: request(origin.appending(path: "api/v1/state"), origin: origin))
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    let bots = try XCTUnwrap((body["data"] as? [String: Any])?["bots"] as? [[String: Any]])
    return try bots.map { bot in
      let roster = bot["roster"] as? [String: Any]
      let waiting = roster?["waiting"] as? [String: Any]
      return Bot(id: try XCTUnwrap(bot["id"] as? String), name: try XCTUnwrap(bot["name"] as? String),
                 pinned: roster?["pinned"] as? Bool ?? false, revision: roster?["revision"] as? Int ?? 0,
                 signal: roster?["signal"] as? String,
                 waitingLabel: try waiting.map { try XCTUnwrap($0["label"] as? String) })
    }
  }

  private static func setPin(_ name: String, _ pinned: Bool, at origin: URL) async throws {
    let all = try await bots(at: origin)
    let bot = try XCTUnwrap(all.first { $0.name == name })
    var post = request(origin.appending(path: "api/v1/bots/\(bot.id)/roster"), origin: origin)
    post.httpMethod = "POST"
    post.setValue("application/json", forHTTPHeaderField: "Content-Type")
    post.httpBody = try JSONSerialization.data(withJSONObject: [
      "operationId": UUID().uuidString.lowercased(), "pinned": pinned, "expectedRevision": bot.revision])
    let (_, response) = try await URLSession.shared.data(for: post)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
  }

  private static func request(_ url: URL, origin: URL) -> URLRequest {
    var request = URLRequest(url: url)
    request.setValue(origin.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")), forHTTPHeaderField: "Origin")
    request.setValue("__Secure-botroom.session_token=fixture", forHTTPHeaderField: "Cookie")
    return request
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}

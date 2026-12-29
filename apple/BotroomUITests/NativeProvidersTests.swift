#if os(iOS)
import Foundation
import XCTest

final class NativeProvidersTests: XCTestCase {
  private static let key = "sk-or-FIXTURE-not-a-real-key-71x9"
  private var origin = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_PROVIDERS_CHECK"] == "1", let value = env["BOTROOM_NATIVE_PROVIDERS_ORIGIN"] else {
      throw XCTSkip("Requires the disposable providers fixture.")
    }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    continueAfterFailure = false
  }

  @MainActor func testAKeyIsAddedUsedAndRemoved() async throws {
    for theme in ["light", "dark"] {
      try await Self.reset(origin)
      let app = launch(theme)
      open("settings.models", in: app)
      capture(app, "models-providers-\(theme)")
      button("settings.providers.openrouter", in: app).tap()
      button("settings.openrouter.add", in: app).tap()
      type(Self.key, into: "settings.service.key", in: app)
      capture(app, "openrouter-add-\(theme)")
      button("settings.service.save", in: app).tap()
      expect("settings.openrouter.status", "Key ending 71x9", in: app)
      XCTAssertFalse(app.secureTextFields["settings.service.key"].exists)
      capture(app, "openrouter-connected-\(theme)")
      back(app)

      button("settings.pickers.openrouter", in: app).tap()
      let flash = toggle("google/gemini-3.5-flash", in: app)
      XCTAssertEqual(flash.value as? String, "1")
      capture(app, "openrouter-picker-\(theme)")
      flash.switches.firstMatch.tap()
      wait(flash, value: "0")
      button("settings.picker.more", in: app).tap()
      XCTAssertTrue(app.textFields["settings.service.search"].waitForExistence(timeout: 5))
      capture(app, "openrouter-picker-more-\(theme)")
      back(app)

      button("settings.providers.openrouter", in: app).tap()
      button("settings.openrouter.remove", in: app).tap()
      app.alerts.buttons["Remove key"].tap()
      XCTAssertTrue(app.buttons["settings.openrouter.add"].waitForExistence(timeout: 10))
      let paths = try await Self.posts(origin).compactMap { $0["path"] as? String }
      XCTAssertEqual(paths, ["key", "models/enabled", "key/remove"].map { "/api/v1/providers/openrouter/\($0)" })
      app.terminate()
    }
  }

  @MainActor func testAModelListChangesAndUndoes() async throws {
    try await Self.reset(origin)
    let app = launch("light")
    open("settings.models", in: app)
    button("settings.pickers.chatgpt", in: app).tap()
    let mini = toggle("gpt-5.5-mini", in: app)
    XCTAssertEqual(mini.value as? String, "1")
    mini.switches.firstMatch.tap()
    wait(mini, value: "0")
    let undo = button("settings.models.undo", in: app)
    capture(app, "chatgpt-picker-changed")
    undo.tap()
    wait(mini, value: "1")
    button("settings.picker.more", in: app).tap()
    let older = toggle("gpt-4.1", in: app)
    older.switches.firstMatch.tap()
    wait(older, value: "1")
    let paths = try await Self.posts(origin).compactMap { $0["path"] as? String }
    XCTAssertEqual(paths, ["picker", "picker/undo", "picker"].map { "/api/v1/model-settings/\($0)" })
  }

  @MainActor func testALostReplyIsReadBackAndARefusalAsksForTheKeyAgain() async throws {
    try await Self.reset(origin, ["lose": true])
    let app = launch("light")
    open("settings.models", in: app)
    button("settings.providers.openrouter", in: app).tap()
    button("settings.openrouter.add", in: app).tap()
    type(Self.key, into: "settings.service.key", in: app)
    button("settings.service.save", in: app).tap()
    expect("settings.openrouter.status", "Key ending 71x9", in: app)
    let sent = try await Self.posts(origin).count
    XCTAssertEqual(sent, 1)
    app.terminate()

    try await Self.reset(origin, ["refuse": true])
    let again = launch("dark")
    open("settings.models", in: again)
    button("settings.providers.openrouter", in: again).tap()
    button("settings.openrouter.add", in: again).tap()
    type(Self.key, into: "settings.service.key", in: again)
    button("settings.service.save", in: again).tap()
    XCTAssertTrue(again.staticTexts["OpenRouter didn’t accept that key. Check it at openrouter.ai/keys and try again."].waitForExistence(timeout: 10))
    XCTAssertFalse(again.buttons["settings.service.save"].isEnabled)
    capture(again, "openrouter-refused")
    type("another-FIXTURE-key", into: "settings.service.key", in: again)
    XCTAssertTrue(again.buttons["settings.service.save"].isEnabled)
    XCUIDevice.shared.press(.home)
    sleep(2)
    again.activate()
    XCTAssertTrue(again.buttons["settings.service.save"].waitForExistence(timeout: 10))
    XCTAssertFalse(again.buttons["settings.service.save"].isEnabled)
  }

  @MainActor func testAProviderIsTestedAddedChangedAndRemoved() async throws {
    try await Self.reset(origin)
    let app = launch("light")
    open("settings.models", in: app)
    button("settings.providers.add", in: app).tap()
    XCTAssertTrue(app.buttons["settings.providers.compatible"].waitForExistence(timeout: 5))
    capture(app, "add-provider")
    app.buttons["settings.providers.compatible"].tap()
    type("Work gateway", into: "settings.service.name", in: app)
    type("https://work.example.com/v1", into: "settings.service.address", in: app)
    type(Self.key, into: "settings.service.key", in: app)
    button("settings.providers.test", in: app).tap()
    XCTAssertTrue(app.staticTexts["Reached https://work.example.com/v1/models. It lists 3 models, like qwen3:8b, llama4, gemma3."].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["settings.providers.save"].isEnabled)
    capture(app, "add-provider-tested")
    button("settings.providers.save", in: app).tap()
    let made = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'settings.providers.custom-' AND label CONTAINS 'Work gateway'")).firstMatch
    XCTAssertTrue(made.waitForExistence(timeout: 10), app.debugDescription)
    made.tap()
    button("settings.custom.advanced", in: app, hit: false).tap()
    if !app.buttons["settings.custom.changeFilter"].waitForExistence(timeout: 3) { app.buttons["Advanced"].firstMatch.tap() }
    button("settings.custom.changeFilter", in: app).tap()
    type("qwen3:8b", into: "settings.service.filter", in: app)
    button("settings.custom.saveFilter", in: app).tap()
    XCTAssertTrue(app.staticTexts["Offers only qwen3:8b."].waitForExistence(timeout: 10))
    capture(app, "custom-provider")
    reachTop(app.buttons["settings.custom.remove"], in: app)
    button("settings.custom.remove", in: app).tap()
    app.alerts.buttons["Remove provider"].tap()
    XCTAssertTrue(app.navigationBars["Models"].waitForExistence(timeout: 10))
    XCTAssertTrue(made.waitForNonExistence(timeout: 10))
    let paths = try await Self.posts(origin).compactMap { $0["path"] as? String }
    XCTAssertEqual(paths.prefix(2).map { $0 }, ["/api/v1/providers/custom/test", "/api/v1/providers/custom"])
    XCTAssertEqual(paths.count, 4)
  }

  @MainActor func testASignInOpensTheSystemsSessionAndComesBack() async throws {
    try await Self.reset(origin, ["subscription": false])
    let app = launch("light")
    open("settings.models", in: app)
    button("settings.providers.chatgpt", in: app).tap()
    button("settings.chatgpt.start", in: app).tap()
    let go = button("settings.chatgpt.continue", in: app)
    capture(app, "chatgpt-steps")
    go.tap()
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let allow = springboard.buttons["Continue"]
    XCTAssertTrue(allow.waitForExistence(timeout: 15), springboard.debugDescription)
    allow.tap()
    expect("settings.chatgpt.status", "Connected. Your bots use your own ChatGPT subscription.", in: app, timeout: 40)
    XCTAssertTrue(button("settings.chatgpt.signOut", in: app).isHittable)
    capture(app, "chatgpt-connected")
    button("settings.chatgpt.signOut", in: app).tap()
    XCTAssertTrue(app.alerts["Sign out of ChatGPT?"].waitForExistence(timeout: 5))
    app.alerts.buttons["Sign out"].tap()
    XCTAssertTrue(app.buttons["settings.chatgpt.start"].waitForExistence(timeout: 10))
    let paths = try await Self.posts(origin).compactMap { ($0["path"] as? String)?.split(separator: "/").last.map(String.init) }
    XCTAssertEqual(paths, ["flows", "respond", "sign-out"])
  }

  @MainActor func testVoiceIsSetUpTestedAndChosen() async throws {
    for theme in ["light", "dark"] {
      try await Self.reset(origin)
      let app = launch(theme, extra: ["--native-home-fixture-dictation", "\(NSTemporaryDirectory())missing.wav"])
      open("settings.tools", in: app)
      capture(app, "tools-\(theme)")
      button("settings.voice", in: app).tap()
      XCTAssertTrue(app.navigationBars["Voice"].waitForExistence(timeout: 10))
      capture(app, "voice-\(theme)")
      button("settings.voice.provider.deepgram", in: app).tap()
      capture(app, "voice-provider-\(theme)")
      type("dg-FIXTURE-not-a-real-key-5e5e", into: "settings.service.key", in: app)
      button("settings.service.save", in: app).tap()
      expect("settings.voice.key", "Deepgram API key ending 5e5e", in: app)
      reachTop(app.buttons["settings.voice.test"], in: app)
      button("settings.voice.test", in: app).tap()
      expect("settings.voice.testResult", "Deepgram Aura answered. Playing it now.", in: app)
      button("settings.voice.makeDefault", in: app).tap()
      expect("settings.voice.state", "Default", in: app)
      capture(app, "voice-provider-ready-\(theme)")
      let field = button("settings.voice.field.voice", in: app, hit: false)
      scroll(to: field, in: app)
      field.tap()
      app.buttons["Orion"].firstMatch.tap()
      button("settings.voice.saveFields", in: app).tap()
      XCTAssertTrue(app.staticTexts["No changes yet."].waitForExistence(timeout: 10))
      back(app)
      button("settings.voice.provider.kokoro", in: app).tap()
      scroll(to: app.textFields["settings.service.baseUrl"], in: app)
      type("https://speech.example.com", into: "settings.service.baseUrl", in: app)
      app.textFields["settings.service.baseUrl"].typeText("\n")
      let save = button("settings.voice.saveFields", in: app)
      scroll(to: save, in: app)
      save.tap()
      scroll(to: button("settings.voice.forget", in: app, hit: false), in: app)
      capture(app, "voice-server-\(theme)")
      let sent = try await Self.posts(origin).compactMap { $0["path"] as? String }
      XCTAssertEqual(sent, ["keys", "speak", "settings", "providers", "providers"].map { "/api/v1/voice/\($0)" })
      app.terminate()
    }
  }

  @MainActor func testToolsAreSetUpAndTheirKeysRemoved() async throws {
    try await Self.reset(origin)
    let app = launch("light")
    open("settings.tools", in: app)
    button("settings.tools.webSearch", in: app).tap()
    button("settings.webSearch.add", in: app).tap()
    type("tvly-FIXTURE-not-a-real-key-7b7b", into: "settings.service.key", in: app)
    capture(app, "web-search-add")
    button("settings.service.save", in: app).tap()
    expect("settings.webSearch.status", "Key ending 7b7b", in: app)
    button("settings.webSearch.remove", in: app).tap()
    app.alerts.buttons["Remove key"].tap()
    XCTAssertTrue(app.buttons["settings.webSearch.add"].waitForExistence(timeout: 10))
    back(app)

    button("settings.tools.homeAssistant", in: app).tap()
    button("settings.homeAssistant.add", in: app).tap()
    type("https://home.example.com", into: "settings.service.address", in: app)
    XCTAssertTrue(app.links["Open your token page"].exists || app.buttons["Open your token page"].exists)
    type("ha-FIXTURE-not-a-real-token-8c8c", into: "settings.service.key", in: app)
    capture(app, "home-assistant-add")
    button("settings.service.save", in: app).tap()
    expect("settings.homeAssistant.status", "Token ending 8c8c", in: app)
    capture(app, "home-assistant")
    button("settings.homeAssistant.remove", in: app).tap()
    app.alerts.buttons["Remove"].tap()
    XCTAssertTrue(app.buttons["settings.homeAssistant.add"].waitForExistence(timeout: 10))
    back(app)

    button("settings.tools.jobSearch", in: app).tap()
    button("settings.jobSearch.add", in: app).tap()
    type("fc-FIXTURE-not-a-real-key-9d9d", into: "settings.service.key", in: app)
    button("settings.service.save", in: app).tap()
    expect("settings.jobSearch.status", "Saved. Your bots use it to search jobs and people.", in: app)
    capture(app, "job-search")
    button("settings.jobSearch.remove", in: app).tap()
    app.alerts.buttons["Remove key"].tap()
    XCTAssertTrue(app.buttons["settings.jobSearch.add"].waitForExistence(timeout: 10))
    back(app)

    let pages = button("settings.tools.keepPages", in: app, hit: false)
    scroll(to: pages, in: app)
    pages.tap()
    app.buttons["90 days"].firstMatch.tap()
    let check = app.buttons["Check Google Drive again"]
    scroll(to: check, in: app)
    check.tap()
    XCTAssertTrue(app.staticTexts["This check did not confirm the connection. Follow the steps above, then check again."].waitForExistence(timeout: 10))
    capture(app, "tools-check")
  }

  @MainActor func testAMemberSeesTheOwnersRulesAndTheHouseholdsKeys() async throws {
    try await Self.reset(origin, ["owner": false, "household": true])
    let app = launch("dark")
    open("settings.models", in: app)
    button("settings.pickers.chatgpt", in: app).tap()
    XCTAssertFalse(toggle("gpt-5.5", in: app).isEnabled)
    XCTAssertTrue(app.staticTexts["Only the workspace owner can change which ones show."].waitForExistence(timeout: 10))
    back(app)
    button("settings.pickers.openrouter", in: app).tap()
    button("settings.picker.ranking", in: app).tap()
    XCTAssertTrue(app.staticTexts["Only the workspace owner can change this."].waitForExistence(timeout: 10))
    XCTAssertFalse(app.switches["settings.ranking.measured"].isEnabled)
    XCTAssertFalse(app.buttons["settings.ranking.add"].exists)
    capture(app, "ranking-member")
    back(app)
    back(app)
    button("settings.providers.openrouter", in: app).tap()
    XCTAssertTrue(app.staticTexts["Using Alex’s OpenRouter key"].waitForExistence(timeout: 10))
    button("settings.service.addOwn", in: app).tap()
    XCTAssertTrue(app.secureTextFields["settings.service.key"].waitForExistence(timeout: 5))
    capture(app, "openrouter-household")
  }

  @MainActor func testTheOwnerRanksModelsAndUndoes() async throws {
    try await Self.reset(origin, ["connected": true])
    let app = launch("light")
    open("settings.models", in: app)
    button("settings.pickers.openrouter", in: app).tap()
    button("settings.picker.ranking", in: app).tap()
    let measured = app.switches["settings.ranking.measured"]
    XCTAssertTrue(measured.waitForExistence(timeout: 10))
    measured.switches.firstMatch.tap()
    wait(measured, value: "0")
    button("settings.ranking.undo", in: app).tap()
    wait(measured, value: "1")
    button("settings.ranking.add", in: app).tap()
    type("aa-FIXTURE-not-a-real-key-4a4a", into: "settings.service.key", in: app)
    button("settings.service.save", in: app).tap()
    XCTAssertTrue(button("settings.ranking.remove", in: app).waitForExistence(timeout: 10))
    capture(app, "ranking")
  }

  @MainActor func testLargestTextKeepsEveryControlReachable() async throws {
    try await Self.reset(origin, ["connected": true, "search": true])
    let app = launch("light", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    open("settings.models", in: app)
    capture(app, "models-ax")
    let row = button("settings.providers.openrouter", in: app, hit: false)
    scroll(to: row, in: app)
    row.tap()
    let replace = button("settings.openrouter.replace", in: app, hit: false)
    scroll(to: replace, in: app)
    replace.tap()
    let field = app.secureTextFields["settings.service.key"]
    scroll(to: field, in: app)
    capture(app, "openrouter-ax")
    scroll(to: app.buttons["settings.service.save"], in: app)
    back(app)
    back(app)
    open("settings.tools", in: app, fromRoster: false)
    capture(app, "tools-ax")
    let voice = button("settings.voice", in: app, hit: false)
    scroll(to: voice, in: app)
    voice.tap()
    XCTAssertTrue(app.navigationBars["Voice"].waitForExistence(timeout: 10))
    capture(app, "voice-ax")
  }

  @MainActor private func launch(_ theme: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString, "-appearance.colorScheme", theme] + extra
    app.launch()
    return app
  }

  @MainActor private func open(_ row: String, in app: XCUIApplication, fromRoster: Bool = true) {
    if fromRoster {
      let account = app.buttons["home.accountRow"]
      XCTAssertTrue(account.waitForExistence(timeout: 30))
      account.tap()
    }
    let found = button(row, in: app, hit: false)
    scroll(to: found, in: app)
    found.tap()
    XCTAssertTrue(app.navigationBars[row == "settings.tools" ? "Tools" : "Models"].waitForExistence(timeout: 10))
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

  @MainActor private func toggle(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let found = app.switches["settings.picker.\(id)"]
    _ = found.waitForExistence(timeout: 10)
    scroll(to: found, in: app)
    return found
  }

  @MainActor private func scroll(to element: XCUIElement, in app: XCUIApplication) {
    for _ in 0..<14 where !(element.exists && element.isHittable && element.frame.maxY < app.frame.maxY - 30) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(element.exists, app.debugDescription)
  }

  @MainActor private func reachTop(_ element: XCUIElement, in app: XCUIApplication) {
    _ = element.waitForExistence(timeout: 5)
    let bar = app.navigationBars.firstMatch
    for _ in 0..<6 where !(element.exists && element.isHittable && element.frame.minY > bar.frame.maxY) { app.swipeDown(velocity: .slow) }
  }

  @MainActor private func type(_ text: String, into id: String, in app: XCUIApplication) {
    let field = app.descendants(matching: .any).matching(identifier: id).firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10), "\(id)\n\(app.debugDescription)")
    if !field.isHittable { scroll(to: field, in: app) }
    field.tap()
    field.typeText(text)
  }

  @MainActor private func expect(_ id: String, _ words: String, in app: XCUIApplication, timeout: TimeInterval = 15) {
    let found = app.descendants(matching: .any).matching(identifier: id).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    if !found.waitForExistence(timeout: 4) {
      for _ in 0..<4 where !found.exists { app.swipeUp(velocity: .slow) }
    }
    XCTAssertTrue(found.waitForExistence(timeout: timeout), "\(words)\n\(app.debugDescription)")
  }

  @MainActor private func wait(_ element: XCUIElement, value: String) {
    let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@ AND isEnabled == true", value), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 10), .completed, element.debugDescription)
  }

  @MainActor private func back(_ app: XCUIApplication) {
    let button = app.navigationBars.buttons.matching(identifier: "BackButton").firstMatch
    if button.waitForExistence(timeout: 5) { button.tap() } else { app.navigationBars.buttons.firstMatch.tap() }
  }

  private static func reset(_ origin: String, _ options: [String: Any] = [:]) async throws {
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__reset")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: options)
    _ = try await URLSession.shared.data(for: request)
  }

  private static func posts(_ origin: String) async throws -> [[String: Any]] {
    let (data, _) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: origin + "/__posts")))
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    return try XCTUnwrap(body["data"] as? [[String: Any]])
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

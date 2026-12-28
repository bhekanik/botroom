import Foundation
import XCTest

final class NativeDictationTests: XCTestCase {
  private struct Audit: Decodable {
    struct Recording: Decodable { let sha: String; let bytes: Int; let type: String; let context: String; let chat: String; let container: String }
    struct Save: Decodable { let sttProvider: String?; let sttFallback: String?; let language: String? }
    let recordings: [Recording]
    let messages: Int
    let saves: [Save]
  }

  private var origin = ""
  private var recording = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_DICTATION_CHECK"] == "1", let value = env["BOTROOM_NATIVE_DICTATION_ORIGIN"],
          let file = env["BOTROOM_NATIVE_DICTATION_RECORDING"] else { throw XCTSkip("Requires the disposable dictation fixture.") }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    recording = file
    continueAfterFailure = false
  }

  @MainActor func testWordsLandInTheDraftAndNothingIsSent() throws {
    try scenario(["delay": 3])
    let app = open("light")
    let field = app.descendants(matching: .any)["composer.field"].firstMatch
    field.tap()
    field.typeText("Hello.")
    capture(app, "idle-light")
    mic(app).tap()
    XCTAssertTrue(status(app, "Listening · Groq Whisper").waitForExistence(timeout: 10), app.debugDescription)
    XCTAssertFalse(app.buttons["composer.send"].isEnabled)
    sleep(2)
    capture(app, "listening-light")
    XCTAssertEqual(try audit().recordings.count, 0, "Nothing leaves the device before the person stops.")
    mic(app).tap()
    XCTAssertTrue(status(app, "Transcribing").waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["composer.send"].isEnabled)
    capture(app, "transcribing-light")
    XCTAssertTrue(waitFor(field, "Hello. Please book the table for seven on Friday."))
    XCTAssertTrue(app.buttons["composer.send"].isEnabled)
    capture(app, "words-light")
    let audit = try audit()
    XCTAssertEqual(audit.recordings.count, 1)
    XCTAssertEqual(audit.recordings[0].type, "audio/mp4")
    XCTAssertEqual(audit.recordings[0].container, "ftyp")
    XCTAssertEqual(audit.recordings[0].context, "dictation-fixture")
    XCTAssertEqual(audit.recordings[0].chat, "chat-butler")
    XCTAssertGreaterThan(audit.recordings[0].bytes, 1000)
    XCTAssertEqual(audit.messages, 0)
    app.terminate()
    app.launch()
    XCTAssertTrue(waitFor(app.descendants(matching: .any)["composer.field"].firstMatch, "Hello. Please book the table for seven on Friday."), "The words are the draft.")
    XCTAssertEqual(try self.audit().messages, 0)
  }

  @MainActor func testALostReplyIsSentAgainOnlyByRetry() throws {
    try scenario(["lose": 1])
    let app = open("dark")
    dictate(app)
    let retry = app.buttons["composer.dictation.retry"]
    XCTAssertTrue(retry.waitForExistence(timeout: 20), app.debugDescription)
    capture(app, "kept-dark")
    sleep(4)
    XCTAssertEqual(try audit().recordings.count, 1, "A recording is never transcribed twice by itself.")
    app.navigationBars.buttons.firstMatch.tap()
    let row = app.descendants(matching: .any)["roster.ButlerBot"].firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()
    XCTAssertTrue(retry.waitForExistence(timeout: 10), "The recording is kept for Retry.")
    retry.tap()
    XCTAssertTrue(waitFor(app.descendants(matching: .any)["composer.field"].firstMatch, "Please book the table for seven on Friday."))
    let audit = try audit()
    XCTAssertEqual(audit.recordings.count, 2)
    XCTAssertEqual(Set(audit.recordings.map(\.sha)).count, 1, "Retry sends the same recording.")
    XCTAssertEqual(audit.messages, 0)
  }

  @MainActor func testCancelLeavingAndTheBackgroundKeepTheMicrophoneHonest() throws {
    try scenario([:])
    let app = open("light")
    mic(app).tap()
    XCTAssertTrue(status(app, "Listening").waitForExistence(timeout: 10))
    app.buttons["composer.dictation.cancel"].tap()
    XCTAssertTrue(status(app, "Listening").waitForNonExistence(timeout: 5))
    mic(app).tap()
    XCTAssertTrue(status(app, "Listening").waitForExistence(timeout: 10))
    app.navigationBars.buttons.firstMatch.tap()
    let row = app.descendants(matching: .any)["roster.ButlerBot"].firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()
    XCTAssertTrue(mic(app).waitForExistence(timeout: 10))
    XCTAssertFalse(app.descendants(matching: .any)["composer.dictation"].exists)
    XCTAssertEqual(mic(app).label, "Dictate")
    mic(app).tap()
    XCTAssertTrue(status(app, "Listening").waitForExistence(timeout: 10))
    sleep(2)
    XCUIDevice.shared.press(.home)
    sleep(2)
    app.activate()
    XCTAssertTrue(status(app, "Recording stopped").waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "interrupted-light")
    XCTAssertEqual(try audit().recordings.count, 0)
    app.buttons["composer.dictation.discard"].tap()
    XCTAssertTrue(mic(app).isEnabled)
    let audit = try audit()
    XCTAssertTrue(audit.recordings.isEmpty && audit.messages == 0)
  }

  @MainActor func testHoldingTheMicrophoneEndsOnRelease() throws {
    try scenario([:])
    let app = open("light")
    mic(app).press(forDuration: 2.5)
    XCTAssertTrue(waitFor(app.descendants(matching: .any)["composer.field"].firstMatch, "Please book the table for seven on Friday."))
    XCTAssertEqual(try audit().recordings.count, 1)
    XCTAssertEqual(try audit().messages, 0)
  }

  @MainActor func testTheLimitTranscribesByItself() throws {
    try scenario(["maxSeconds": 3])
    let app = open("light")
    mic(app).tap()
    XCTAssertTrue(waitFor(app.descendants(matching: .any)["composer.field"].firstMatch, "Please book the table for seven on Friday."))
    XCTAssertEqual(try audit().recordings.count, 1)
  }

  @MainActor func testPermissionAndSetUpSayWhatToDo() throws {
    for scheme in ["light", "dark"] {
      try scenario([:])
      let denied = open(scheme, microphone: "denied")
      mic(denied).tap()
      XCTAssertTrue(status(denied, "The microphone is off for Botroom.").waitForExistence(timeout: 10))
      XCTAssertEqual(denied.buttons["composer.dictation.fix"].label, "Open Settings")
      capture(denied, "denied-\(scheme)")
      denied.buttons["composer.dictation.dismiss"].tap()
      XCTAssertFalse(denied.buttons["composer.dictation.fix"].exists)
      denied.terminate()
      let asked = open(scheme, microphone: "ask")
      mic(asked).tap()
      let proceed = asked.buttons["composer.dictation.continue"]
      XCTAssertTrue(proceed.waitForExistence(timeout: 10))
      XCTAssertTrue(status(asked, "sends what you say to Groq Whisper").exists)
      capture(asked, "ask-\(scheme)")
      proceed.tap()
      XCTAssertTrue(status(asked, "Listening").waitForExistence(timeout: 10))
      sleep(1)
      capture(asked, "listening-\(scheme)-empty")
      asked.terminate()
      let refused = open(scheme, microphone: "refuse")
      mic(refused).tap()
      XCTAssertTrue(refused.buttons["composer.dictation.continue"].waitForExistence(timeout: 10))
      refused.buttons["composer.dictation.continue"].tap()
      XCTAssertTrue(status(refused, "The microphone is off for Botroom.").waitForExistence(timeout: 10))
      refused.terminate()
      try scenario(["notSetUp": true])
      let missing = open(scheme)
      mic(missing).tap()
      XCTAssertTrue(status(missing, "Dictation needs Groq Whisper set up. Add your Groq key first.").waitForExistence(timeout: 10))
      capture(missing, "not-set-up-\(scheme)")
      missing.buttons["composer.dictation.fix"].tap()
      XCTAssertTrue(missing.navigationBars["Voice"].waitForExistence(timeout: 10), "Voice settings open in the app.")
      missing.buttons["settings.place.done"].tap()
      missing.terminate()
      try scenario(["cap": true])
      let capped = open(scheme)
      dictate(capped)
      XCTAssertTrue(status(capped, "Your monthly speech limit is reached").waitForExistence(timeout: 10))
      capture(capped, "limit-\(scheme)")
      capped.terminate()
      XCTAssertEqual(try audit().messages, 0)
    }
  }

  @MainActor func testSettingsChooseTheProviderFallbackAndLanguage() throws {
    for scheme in ["dark", "light"] {
      try scenario([:])
      let app = open(scheme, conversation: false)
      app.buttons["home.accountRow"].tap()
      XCTAssertTrue(app.buttons["settings.timezone"].waitForExistence(timeout: 10), app.debugDescription)
      for row in ["settings.tools", "settings.voice"] {
        setting(row, in: app).tap()
      }
      let provider = app.descendants(matching: .any)["settings.voice.dictation"].firstMatch
      XCTAssertTrue(provider.waitForExistence(timeout: 10))
      capture(app, "settings-\(scheme)")
      choose(app, "settings.voice.dictation.language", "isiZulu")
      setting("settings.voice.provider.self", in: app).tap()
      let fallback = app.buttons["settings.voice.useFallback"]
      XCTAssertTrue(fallback.waitForExistence(timeout: 10))
      fallback.tap()
      let stop = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == 'Stop using as fallback'"), object: fallback)
      XCTAssertEqual(XCTWaiter.wait(for: [stop], timeout: 10), .completed)
      capture(app, "settings-chosen-\(scheme)")
      let audit = try audit()
      XCTAssertEqual(audit.saves.compactMap(\.sttFallback), ["self"])
      XCTAssertEqual(audit.saves.compactMap(\.language), ["zu"])
      app.terminate()
    }
  }

  @MainActor private func setting(_ id: String, in app: XCUIApplication) -> XCUIElement {
    let control = app.descendants(matching: .any)[id].firstMatch
    for _ in 0..<6 where !(control.exists && control.isHittable) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(control.exists && control.isHittable, app.debugDescription)
    return control
  }

  @MainActor private func choose(_ app: XCUIApplication, _ picker: String, _ option: String) {
    let before = (try? audit().saves.count) ?? 0
    setting(picker, in: app).tap()
    let choice = app.buttons[option].firstMatch
    XCTAssertTrue(choice.waitForExistence(timeout: 5), app.debugDescription)
    choice.tap()
    let deadline = Date.now.addingTimeInterval(10)
    while (try? audit().saves.count) == before, Date.now < deadline { usleep(200_000) }
  }

  @MainActor private func open(_ scheme: String, microphone: String = "granted", conversation: Bool = true) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                           "--native-home-fixture-dictation", recording, "--native-home-fixture-microphone", microphone, "-appearance.colorScheme", scheme]
      + (conversation ? ["--native-home-fixture-open", "bot:butler"] : [])
    app.launch()
    XCTAssertTrue(app.descendants(matching: .any)[conversation ? "composer.dictate" : "roster"].firstMatch.waitForExistence(timeout: 30))
    return app
  }

  @MainActor private func mic(_ app: XCUIApplication) -> XCUIElement { app.buttons["composer.dictate"].firstMatch }

  @MainActor private func dictate(_ app: XCUIApplication) {
    mic(app).tap()
    XCTAssertTrue(status(app, "Listening").waitForExistence(timeout: 10))
    sleep(2)
    mic(app).tap()
  }

  @MainActor private func status(_ app: XCUIApplication, _ words: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  @MainActor private func waitFor(_ field: XCUIElement, _ words: String) -> Bool {
    let landed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", words), object: field)
    return XCTWaiter.wait(for: [landed], timeout: 20) == .completed
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = app.screenshot()
    if let folder = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_DICTATION_OUTPUT"] {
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

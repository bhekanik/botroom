import Foundation
import XCTest

final class NativeVoiceModeTests: XCTestCase {
  private struct Audit: Decodable {
    struct Recording: Decodable { let bytes: Int; let type: String; let context: String; let chat: String; let container: String }
    let recordings: [Recording]
    let messages: Int
    let texts: [String]
  }

  private var origin = ""
  private var speech = ""

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_VOICE_CHECK"] == "1", let value = env["BOTROOM_NATIVE_VOICE_ORIGIN"],
          let file = env["BOTROOM_NATIVE_VOICE_SPEECH"] else { throw XCTSkip("Requires the disposable dictation fixture and a recorded sentence.") }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    speech = file
    continueAfterFailure = false
  }

  @MainActor func testASentenceIsHeardSentAndTheStripSaysEachStep() throws {
    for (scheme, large) in [("light", false), ("dark", false), ("light", true)] {
      try scenario(["accept": true, "words": "Book the dentist for Tuesday."])
      let app = open(scheme, large: large)
      let name = "\(scheme)\(large ? "-large" : "")"
      if !large { capture(app, "idle-\(name)") }
      toggle(app).tap()
      XCTAssertTrue(status(app, "Listening").waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "listening-\(name)")
      XCTAssertEqual(try audit().recordings.count, 0, "Nothing leaves the device before the turn ends.")
      XCTAssertTrue(status(app, "ButlerBot is thinking · listening").waitForExistence(timeout: 30), app.debugDescription)
      capture(app, "working-\(name)")
      let audit = try audit()
      XCTAssertEqual(audit.texts, ["Book the dentist for Tuesday."])
      XCTAssertEqual(audit.recordings.count, 1)
      XCTAssertEqual(audit.recordings[0].type, "audio/mp4")
      XCTAssertEqual(audit.recordings[0].container, "ftyp")
      XCTAssertEqual(audit.recordings[0].chat, "chat-butler")
      app.buttons["composer.voiceMode.stop"].tap()
      XCTAssertTrue(app.descendants(matching: .any)["composer.voiceMode"].waitForNonExistence(timeout: 5))
      XCTAssertFalse((field(app).value as? String ?? "").contains("Book the dentist"), "Voice mode leaves the draft alone.")
      XCTAssertEqual(try self.audit().texts.count, 1, "Stop sends nothing more.")
      app.terminate()
    }
  }

  @MainActor func testARefusedSendLeavesTheWordsInTheMessageBox() throws {
    try scenario(["words": "Book the dentist for Tuesday."])
    let app = open("light")
    toggle(app).tap()
    XCTAssertTrue(status(app, "Couldn’t send that. Your words are in the message box.").waitForExistence(timeout: 40), app.debugDescription)
    capture(app, "refused-light")
    let draft = field(app).value as? String ?? ""
    XCTAssertEqual(draft.components(separatedBy: "Book the dentist for Tuesday.").count, 2, "The words are in the message box once: \(draft)")
    XCTAssertEqual(try audit().texts, ["Book the dentist for Tuesday."])
  }

  @MainActor func testLeavingTheAppEndsIt() throws {
    try scenario(["accept": true])
    let app = open("light")
    toggle(app).tap()
    XCTAssertTrue(status(app, "Listening").waitForExistence(timeout: 15))
    XCUIDevice.shared.press(.home)
    sleep(2)
    app.activate()
    XCTAssertTrue(app.descendants(matching: .any)["composer.voiceMode"].waitForNonExistence(timeout: 5), "Voice mode ends in the background.")
    XCTAssertTrue(toggle(app).waitForExistence(timeout: 5))
    XCTAssertEqual(toggle(app).label, "Start voice mode")
  }

  @MainActor func testPermissionAndSetUpSayWhatToDo() throws {
    for scheme in ["light", "dark"] {
      try scenario([:])
      let denied = open(scheme, microphone: "denied")
      toggle(denied).tap()
      XCTAssertTrue(status(denied, "The microphone is off for Botroom.").waitForExistence(timeout: 10))
      XCTAssertEqual(denied.buttons["composer.voiceMode.fix"].label, "Open Settings")
      capture(denied, "denied-\(scheme)")
      denied.terminate()
      let asked = open(scheme, microphone: "ask")
      toggle(asked).tap()
      let proceed = asked.buttons["composer.voiceMode.continue"]
      XCTAssertTrue(proceed.waitForExistence(timeout: 10))
      XCTAssertTrue(status(asked, "sends what you say to Groq Whisper").exists)
      capture(asked, "ask-\(scheme)")
      proceed.tap()
      XCTAssertTrue(status(asked, "Listening").waitForExistence(timeout: 15))
      asked.terminate()
      try scenario(["notSetUp": true])
      let missing = open(scheme)
      toggle(missing).tap()
      XCTAssertTrue(status(missing, "Voice mode needs Groq Whisper set up. Add your Groq key first.").waitForExistence(timeout: 10))
      capture(missing, "not-set-up-\(scheme)")
      missing.buttons["composer.voiceMode.fix"].tap()
      XCTAssertTrue(missing.navigationBars["Voice"].waitForExistence(timeout: 10), "Voice settings open in the app.")
      missing.terminate()
      XCTAssertEqual(try audit().messages, 0)
    }
  }

  @MainActor private func open(_ scheme: String, microphone: String = "granted", large: Bool = false) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", UUID().uuidString,
                           "--native-home-fixture-voice", speech, "--native-home-fixture-microphone", microphone,
                           "--native-home-fixture-open", "bot:butler", "-appearance.colorScheme", scheme]
      + (large ? ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"] : [])
    app.launch()
    XCTAssertTrue(toggle(app).waitForExistence(timeout: 30), app.debugDescription)
    return app
  }

  @MainActor private func toggle(_ app: XCUIApplication) -> XCUIElement { app.buttons["composer.voiceMode.toggle"].firstMatch }
  @MainActor private func field(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["composer.field"].firstMatch }

  @MainActor private func status(_ app: XCUIApplication, _ words: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = app.screenshot()
    if let folder = ProcessInfo.processInfo.environment["BOTROOM_NATIVE_VOICE_OUTPUT"] {
      try? shot.pngRepresentation.write(to: URL(filePath: folder).appending(path: "iphone-voice-\(name).png"))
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

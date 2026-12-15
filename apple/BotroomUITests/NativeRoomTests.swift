#if os(iOS)
import Foundation
import XCTest

final class NativeRoomTests: XCTestCase {
  private var origin = ""
  private var output: URL?
  private static let day = "1780045200000"
  private static let night = "1780174800000"

  override func setUpWithError() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_NATIVE_ROOM_CHECK"] == "1", let value = env["BOTROOM_NATIVE_ROOM_ORIGIN"] else { throw XCTSkip("Requires web/e2e/fixture-server.mjs.") }
    let url = try XCTUnwrap(URL(string: value))
    XCTAssertTrue(url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? ""))
    origin = value
    output = env["BOTROOM_NATIVE_ROOM_OUTPUT"].map { URL(filePath: $0) }
    if let output { try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true) }
    continueAfterFailure = false
  }

  @MainActor func testTheRoomOpensFromTheTopBarAndCloses() throws {
    for (theme, time) in [("light", Self.day), ("dark", Self.night), ("dark", Self.day), ("light", Self.night)] {
      let app = launch(theme, time: time)
      let roster = app.descendants(matching: .any)["roster"]
      XCTAssertTrue(roster.waitForExistence(timeout: 30), app.debugDescription)
      XCTAssertFalse(app.descendants(matching: .any)["room"].exists, "The room runs only while it is open")
      let screen = app.windows.firstMatch.frame
      XCTAssertGreaterThan(roster.frame.height / screen.height, 0.7, "The list keeps the screen")
      if time == Self.day { capture(app, "home-\(theme)") }
      let room = open(app)
      let bots = room.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'room.bot.'"))
      XCTAssertTrue(bots.firstMatch.waitForExistence(timeout: 15))
      XCTAssertEqual(bots.count, 8, "The fixture has eight bots, and the room shows up to ten")
      XCTAssertFalse(room.descendants(matching: .any)["room.more"].exists)
      XCTAssertEqual(room.frame.width, screen.width, accuracy: 1, "The room is as wide as the screen")
      XCTAssertTrue(screen.contains(room.frame), "\(room.frame) is all on screen")
      let summary = app.staticTexts["room.summary"]
      XCTAssertTrue(summary.exists && summary.frame.maxY <= room.frame.minY + 1, "The summary sits above the room, not over its lamps")
      sleep(2)
      capture(app, "room-\(theme)-\(time == Self.day ? "day" : "night")")
      app.buttons["room.close"].tap()
      XCTAssertTrue(roster.waitForExistence(timeout: 10))
      XCTAssertTrue(waitForAbsence(app.descendants(matching: .any)["room"]), app.debugDescription)
      app.terminate()
    }
  }

  @MainActor func testTheOpenRoomKeepsMovingFromItsFirstFrame() throws {
    let app = launch("light", time: Self.day)
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 30))
    open(app)
    sleep(1)
    let first = positions(app)
    XCTAssertFalse(first.isEmpty)
    let end = Date().addingTimeInterval(50)
    var moved = false
    while Date() < end, !moved {
      sleep(1)
      moved = positions(app) != first
    }
    XCTAssertTrue(moved, "No bot or bubble moved in 50 s, so the room drew its first frame and stopped")
    app.terminate()
  }

  @MainActor func testTappingABotInTheRoomOpensItsConversation() throws {
    let app = launch("light", time: Self.day)
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 30))
    let room = open(app)
    let bot = room.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'room.bot.'")).firstMatch
    XCTAssertTrue(bot.waitForExistence(timeout: 15))
    let name = bot.label.components(separatedBy: ",").first ?? ""
    bot.tap()
    XCTAssertTrue(app.descendants(matching: .any)["composer.field"].waitForExistence(timeout: 15), app.debugDescription)
    XCTAssertTrue(app.navigationBars.staticTexts[name].exists || app.staticTexts[name].exists, "Opened \(name)")
    XCTAssertFalse(app.descendants(matching: .any)["room"].exists)
    capture(app, "room-opened-\(name)")
    app.terminate()
  }

  @MainActor func testTheRoomRestsUnderReducedMotionAndLargestText() throws {
    let still = launch("light", time: Self.day, extra: ["-appearance.reduceMotion", "YES"])
    XCTAssertTrue(still.descendants(matching: .any)["roster"].waitForExistence(timeout: 30))
    open(still)
    sleep(2)
    let before = positions(still)
    sleep(3)
    XCTAssertEqual(before, positions(still), "Under Reduce Motion no bot walks")
    capture(still, "room-reduced-motion")
    still.terminate()

    let large = launch("light", time: Self.day, extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    XCTAssertTrue(large.descendants(matching: .any)["roster"].waitForExistence(timeout: 30))
    capture(large, "home-largest-text")
    let room = open(large)
    let screen = large.windows.firstMatch.frame
    XCTAssertEqual(room.frame.width, screen.width, accuracy: 1)
    XCTAssertTrue(screen.contains(room.frame), "\(room.frame) is all on screen")
    XCTAssertLessThanOrEqual(large.staticTexts["room.summary"].frame.maxY, room.frame.minY + 1)
    sleep(2)
    capture(large, "room-largest-text")
    large.terminate()
  }

  @MainActor func testTheRoomCost() throws {
    guard ProcessInfo.processInfo.environment["BOTROOM_NATIVE_ROOM_COST"] == "1" else { throw XCTSkip("Measures CPU only when asked.") }
    let app = launch("light", time: Self.day)
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 30))
    open(app)
    sleep(3)
    let options = XCTMeasureOptions()
    options.iterationCount = 3
    measure(metrics: [XCTCPUMetric(application: app), XCTMemoryMetric(application: app)], options: options) {
      sleep(20)
    }
    app.terminate()
  }

  @MainActor func testTheCostWithTheRoomClosed() throws {
    guard ProcessInfo.processInfo.environment["BOTROOM_NATIVE_ROOM_COST"] == "1" else { throw XCTSkip("Measures CPU only when asked.") }
    let app = launch("light", time: Self.day)
    XCTAssertTrue(app.descendants(matching: .any)["roster"].waitForExistence(timeout: 30))
    sleep(3)
    let options = XCTMeasureOptions()
    options.iterationCount = 3
    measure(metrics: [XCTCPUMetric(application: app)], options: options) {
      sleep(20)
    }
    app.terminate()
  }

  @MainActor @discardableResult private func open(_ app: XCUIApplication) -> XCUIElement {
    let button = app.buttons["home.room"]
    XCTAssertTrue(button.waitForExistence(timeout: 15), app.debugDescription)
    button.tap()
    let room = app.descendants(matching: .any)["room"]
    XCTAssertTrue(room.waitForExistence(timeout: 15), app.debugDescription)
    return room
  }

  @MainActor private func waitForAbsence(_ element: XCUIElement) -> Bool {
    let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
    return XCTWaiter().wait(for: [gone], timeout: 10) == .completed
  }

  private func positions(_ app: XCUIApplication) -> [String] {
    let bots = app.descendants(matching: .any)["room"].buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'room.bot.' OR identifier BEGINSWITH 'room.bubble.'"))
    return bots.allElementsBoundByIndex.map { "\($0.identifier) \(Int($0.frame.midX)) \(Int($0.frame.midY))" }.sorted()
  }

  @MainActor private func launch(_ theme: String, time: String, extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--native-home-fixture-origin", origin, "--native-home-fixture-account", "fixture-owner", "-appearance.colorScheme", theme] + extra
    app.launchEnvironment["BOTROOM_FIXTURE_ROOM_TIME"] = time
    app.launch()
    return app
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = app.screenshot()
    let attachment = XCTAttachment(screenshot: shot)
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    if let output { try? shot.pngRepresentation.write(to: output.appending(path: "\(name).png")) }
  }
}
#endif

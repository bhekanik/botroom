#if os(macOS)
import AppKit
import XCTest

final class UnreadConversationMacTests: XCTestCase {
  @MainActor func testUnreadLandingAndReturnToLatest() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_UNREAD_MAC_CHECK"] == "1" else { throw XCTSkip("Requires the isolated unread fixture.") }
    let log = try XCTUnwrap(env["BOTROOM_UNREAD_MAC_LOG"])
    continueAfterFailure = false
    _ = NSApplication.shared
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.unreadcheck")
    app.launchEnvironment["BOTROOM_UNREAD_LAYOUT_TRACE"] = env["BOTROOM_UNREAD_LAYOUT_TRACE"]
    app.launchArguments = ["--conversation-unread-fixture", "--conversation-unread-window", "--conversation-unread-log", log, "-appearance.colorScheme", "light"]
    app.launch()
    app.typeKey("0", modifierFlags: .command)
    defer { app.terminate() }
    let earlier = app.buttons["conversation.earlierUnread"]
    XCTAssertTrue(earlier.waitForExistence(timeout: 15))
    XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "New messages")).firstMatch.waitForExistence(timeout: 5))
    let first = try waitForReceipt(401, path: log)
    XCTAssertTrue(first.contains(401), "The visible unread reply must receive its own receipt.")
    XCTAssertFalse(first.contains(499), "The newest reply starts below the viewport.")
    capture(app, "mac-unread-landing")
    earlier.click()
    XCTAssertTrue(earlier.waitForNonExistence(timeout: 5))
    let reply1 = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ OR value BEGINSWITH %@", "Reply 1.", "Reply 1.")).firstMatch
    XCTAssertTrue(reply1.waitForExistence(timeout: 5))
    let jump = app.buttons["Jump to latest"]
    XCTAssertTrue(jump.exists)
    jump.click()
    let reply499 = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ OR value BEGINSWITH %@", "Reply 499.", "Reply 499.")).firstMatch
    XCTAssertTrue(reply499.waitForExistence(timeout: 5))
    XCTAssertTrue(jump.waitForNonExistence(timeout: 5))
    capture(app, "mac-unread-latest")
    let final = try waitForReceipt(499, path: log)
    XCTAssertTrue(final.contains(499))
    XCTAssertFalse(final.contains(101), "Replies never displayed must stay unread.")
  }

  @MainActor func testAReplyBehindDetailsStaysUnreadUntilDismissal() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["BOTROOM_UNREAD_MAC_CHECK"] == "1" else { throw XCTSkip("Requires the isolated unread fixture.") }
    let log = try XCTUnwrap(env["BOTROOM_UNREAD_MAC_LOG"])
    continueAfterFailure = false
    _ = NSApplication.shared
    let app = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.botroom.unreadcheck")
    app.launchEnvironment["BOTROOM_UNREAD_LAYOUT_TRACE"] = env["BOTROOM_UNREAD_LAYOUT_TRACE"]
    let release = URL(filePath: log + ".release")
    try? FileManager.default.removeItem(at: release)
    defer { try? FileManager.default.removeItem(at: release) }
    app.launchArguments = ["--conversation-unread-fixture", "--conversation-unread-window", "--conversation-unread-hold", release.path,
                           "--conversation-unread-log", log, "-appearance.colorScheme", "dark"]
    app.launch()
    app.typeKey("0", modifierFlags: .command)
    defer { app.terminate() }
    let menus = app.menuButtons.matching(NSPredicate(format: "label == %@ OR label == %@", "More", "More actions"))
    XCTAssertTrue(menus.firstMatch.waitForExistence(timeout: 5))
    let more = try XCTUnwrap(menus.allElementsBoundByIndex.first(where: \.isHittable))
    more.click()
    app.menuItems["How was this done?"].firstMatch.click()
    let done = app.buttons["Done"].firstMatch
    XCTAssertTrue(done.waitForExistence(timeout: 5))
    try Data().write(to: release, options: .atomic)
    let readFinished = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      guard let data = try? Data(contentsOf: URL(filePath: log)),
            let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
      return (value["attentionReads"] as? Int ?? 0) > 0
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [readFinished], timeout: 10), .completed)
    XCTAssertTrue(try Self.proof(log).isEmpty, "A loaded unread list cannot mark replies behind the sheet.")
    capture(app, "mac-unread-covered")
    done.click()
    _ = try waitForReceipt(401, path: log)
    capture(app, "mac-unread-dark")
  }

  @MainActor private func waitForReceipt(_ id: Int, path: String) throws -> Set<Int> {
    let fact = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      (try? Self.proof(path).contains(id)) == true
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [fact], timeout: 8), .completed)
    return try Self.proof(path)
  }

  private nonisolated static func proof(_ path: String) throws -> Set<Int> {
    let data = try Data(contentsOf: URL(filePath: path))
    let value = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    return Set(try XCTUnwrap(value["read"] as? [Int]))
  }

  @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
    let window = app.windows.firstMatch
    print("UNREAD-XCUI-WINDOW \(name) \(window.frame)")
    let attachment = XCTAttachment(screenshot: window.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
#endif

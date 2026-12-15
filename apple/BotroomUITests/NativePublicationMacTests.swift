#if os(macOS)
import AppKit
import XCTest

final class NativePublicationMacTests: XCTestCase {
  @MainActor func testInstallTestFlightBuildKeepsSignedInHome() throws {
    let env = ProcessInfo.processInfo.environment
    guard let expected = env["BOTROOM_INSTALL_MAC_BUILD"] else {
      throw XCTSkip("Requires an explicitly selected TestFlight build.")
    }
    XCTAssertEqual(expected.count, 12)
    XCTAssertTrue(expected.allSatisfy(\.isNumber))
    continueAfterFailure = false
    let installedInfo = URL(fileURLWithPath: "/Applications/Botroom.app/Contents/Info.plist")
    func installedBuild() -> String? {
      guard let data = try? Data(contentsOf: installedInfo),
            let info = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any] else { return nil }
      return info["CFBundleVersion"] as? String
    }
    if installedBuild() != expected {
      let testFlight = XCUIApplication(bundleIdentifier: "com.apple.TestFlight")
      testFlight.activate()
      let selectedApp = testFlight.staticTexts.matching(NSPredicate(format: "label == %@ OR value == %@", "Botroom", "Botroom")).firstMatch
      XCTAssertTrue(selectedApp.waitForExistence(timeout: 15))
      let selectedBuild = testFlight.staticTexts.matching(NSPredicate(
        format: "(label BEGINSWITH[c] %@ OR value BEGINSWITH[c] %@) AND (label ENDSWITH %@ OR value ENDSWITH %@)",
        "VERSION:", "VERSION:", expected, expected)).firstMatch
      XCTAssertTrue(selectedBuild.waitForExistence(timeout: 15), "TestFlight must display the requested build before Update. \(testFlight.debugDescription)")
      let update = testFlight.buttons["Update"]
      XCTAssertTrue(update.isHittable)
      let window = testFlight.windows.firstMatch
      let bounds = window.frame
      let button = update.frame
      XCTAssertTrue(bounds.contains(button), "Update must be inside the visible TestFlight window.")
      window.coordinate(withNormalizedOffset: .zero)
        .withOffset(CGVector(dx: button.midX - bounds.minX, dy: button.midY - bounds.minY)).click()
      let installed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in installedBuild() == expected }, object: nil)
      XCTAssertEqual(XCTWaiter.wait(for: [installed], timeout: 120), .completed)
    }
    XCTAssertEqual(installedBuild(), expected)
    XCTAssertTrue(NSWorkspace.shared.open(URL(fileURLWithPath: "/Applications/Botroom.app")))
    let running = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      NSRunningApplication.runningApplications(withBundleIdentifier: "xyz.planetaryescape.Botroom")
        .contains { $0.isFinishedLaunching }
    }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [running], timeout: 20), .completed)
    let botroom = XCUIApplication(bundleIdentifier: "xyz.planetaryescape.Botroom")
    botroom.activate()
    botroom.typeKey("0", modifierFlags: .command)
    XCTAssertTrue(botroom.descendants(matching: .any)["roster"].waitForExistence(timeout: 20),
                  "The installed build must retain its signed-in Home.")
    XCTAssertFalse(botroom.textFields["welcome.email"].exists)
  }
}
#endif

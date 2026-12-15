#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct GrantCardsTests {
  private static let password = "FIXTURE-not-a-real-secret-71"

  private func cards(_ policy: [[String: Any]] = [], credentials: [[String: Any]] = []) throws -> [DecisionCard] {
    let data: [String: Any] = ["policyCards": policy, "credentialRequests": credentials, "workers": [["id": "w1", "name": "Workbox"]], "jobs": [["id": "j1", "botId": "pa"]],
                               "bots": [["id": "pa", "name": "PA", "access": ["mine": true]]], "chats": [["id": "c1", "botId": "pa"]], "viewer": ["owner": true]]
    return try #require(DecisionCardSet.decode(JSONSerialization.data(withJSONObject: ["data": data]))).cards
  }

  private func credential() throws -> CredentialAsk {
    let row: [String: Any] = ["id": "k1", "chatId": "c1", "botId": "pa", "kind": "new", "status": "pending", "name": "council_login", "label": "Council login", "purpose": "Read the bill.",
                              "fields": [["name": "password", "label": "Password", "secret": true]], "use": ["hosts": ["council.example.org"], "commands": [String]()], "fingerprint": "fc", "created": 1]
    guard case .credential(let ask) = try cards(credentials: [row])[0].content else { throw CancellationError() }
    return ask
  }

  private func shell(_ scope: [String: Any], sink: String, revision: Int = 1, deadline: Double = Date.now.timeIntervalSince1970 * 1000 + 600_000) throws -> DecisionCard {
    try cards([["id": "g1", "chatId": "c1", "created": 1, "deadline": deadline, "fingerprint": "fg", "revision": revision, "status": "pending", "payload": [
      "kind": "job", "jobId": "j1", "input": ["kind": "shell", "command": "curl https://api.example.com", "workerId": "w1"], "computer": ["id": "w1", "name": "Workbox"],
      "capabilityOffer": ["sink": sink, "scope": scope, "dataClass": "private", "expiry": "30d", "expiries": ["30d", "90d"]]]]])[0]
  }

  private func window(_ view: some View, size: NSSize = NSSize(width: 480, height: 620), scheme: NSAppearance.Name = .aqua) -> (NSWindow, NSHostingView<AnyView>) {
    let host = NSHostingView(rootView: AnyView(view))
    let frame = NSRect(origin: OffscreenWindow.origin, size: size)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled], backing: .buffered, defer: false)
    window.appearance = NSAppearance(named: scheme)
    window.contentView = host
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    return (window, host)
  }

  private func eventually(_ check: () -> Bool) async throws -> Bool {
    for _ in 0..<200 {
      if check() { return true }
      try await Task.sleep(for: .milliseconds(50))
    }
    return false
  }

  private func body(_ entry: SecretEntry) throws -> some View {
    CredentialBody(ask: try credential(), entry: entry, address: try BotroomAddress.parse("cards.example.com"), busy: false).frame(width: 400)
  }

  @Test func aTypedSecretIsClearedWhenItsCardGoesAway() async throws {
    let entry = SecretEntry()
    entry["password"] = "early"
    let (window, host) = window(try body(entry))
    defer { window.orderOut(nil); window.contentView = nil }
    #expect(try await eventually { entry.isEmpty }, "A visit starts empty.")
    entry["password"] = Self.password
    host.rootView = AnyView(Text("Sign in"))
    #expect(try await eventually { entry.isEmpty })
  }

  @Test func leavingTheMacIsHidingMinimisingLockingSleepingOrQuitting() {
    let signals = LeavingSignal.all
    #expect(signals.map(\.name) == [NSApplication.didHideNotification, NSApplication.willTerminateNotification, NSWindow.didMiniaturizeNotification,
                                    NSWorkspace.sessionDidResignActiveNotification, NSWorkspace.willSleepNotification])
    #expect(signals.map { $0.center === NSWorkspace.shared.notificationCenter } == [false, false, false, true, true])
  }

  @Test func aTypedSecretIsClearedOnEachLeavingSignal() async throws {
    let center = NotificationCenter()
    let names = LeavingSignal.all.map(\.name)
    let entry = SecretEntry()
    entry["password"] = "early"
    let (window, _) = window(try body(entry).environment(\.leavingSignals, names.map { LeavingSignal(center: center, name: $0) }))
    defer { window.orderOut(nil); window.contentView = nil }
    #expect(try await eventually { entry.isEmpty })
    for name in names {
      entry["password"] = Self.password
      center.post(name: name, object: nil)
      #expect(try await eventually { entry.isEmpty }, "\(name.rawValue)")
    }
  }

  @Test func theSecretIsTypedIntoASecureFieldThatShowsNothing() async throws {
    let entry = SecretEntry()
    entry["password"] = "early"
    let (window, host) = window(try body(entry))
    defer { window.orderOut(nil); window.contentView = nil }
    #expect(try await eventually { entry.isEmpty })
    entry["password"] = Self.password
    func fields(_ view: NSView) -> [NSSecureTextField] { (view as? NSSecureTextField).map { [$0] } ?? view.subviews.flatMap(fields) }
    #expect(try await eventually { host.layoutSubtreeIfNeeded(); return fields(host).first?.stringValue == Self.password })
    let field = try #require(fields(host).first)
    #expect((field.accessibilityValue() as? String)?.contains("FIXTURE") != true && field.accessibilityLabel()?.contains("FIXTURE") != true)
  }

  @Test func theSheetIsBoundToTheOfferItWasOpenedFor() throws {
    let card = try shell(["recipients": ["sam@example.com"]], sink: "net.send")
    let binding = try #require(GrantBinding(card))
    #expect(binding == GrantBinding(card))
    #expect(GrantBinding(try shell(["recipients": ["sam@example.com"]], sink: "net.send", revision: 2)) != binding)
    #expect(GrantBinding(try shell(["recipients": ["sam@example.com", "lee@example.com"]], sink: "net.send")) != binding)
    #expect(GrantBinding(try shell(["recipients": ["sam@example.com"]], sink: "net.send", deadline: 1)) == nil, "A card that timed out opens no sheet.")
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["GRANT_SHEET_OUTPUT"] != nil)) func writesTheGrantSheet() async throws {
    Typography.registerFonts()
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["GRANT_SHEET_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let shots = [("read", try shell(["hosts": ["api.example.com"], "methods": ["GET", "HEAD"]], sink: "net.read"), String?.none),
                 ("send", try shell(["recipients": ["sam@example.com"], "hosts": ["forms.example.org"], "methods": ["POST"], "maxBytes": 65536], sink: "net.send"), "This grant is no longer offered.")]
    for (name, card, notice) in shots {
      let grant = try #require(card.grantOffer)
      for scheme in [NSAppearance.Name.aqua, .darkAqua] {
        let sheet = GrantSheet(offer: grant.offer, bot: grant.bot, crossing: grant.crossing, busy: false, held: false, notice: notice, grant: { _ in })
          .environment(\.colorScheme, scheme == .darkAqua ? .dark : .light).foregroundStyle(Palette.foreground)
        let (window, host) = window(sheet, size: NSSize(width: 480, height: 720), scheme: scheme)
        defer { window.orderOut(nil); window.contentView = nil }
        for _ in 0..<15 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
        let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: rep)
        let file = output.appending(path: "mac-sheet-\(name)-\(scheme == .darkAqua ? "dark" : "light").png")
        let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, try #require(rep.cgImage), nil)
        #expect(CGImageDestinationFinalize(destination))
      }
    }
  }
}
#endif

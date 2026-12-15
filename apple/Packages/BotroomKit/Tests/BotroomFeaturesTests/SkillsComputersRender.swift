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

@MainActor @Suite(.serialized) struct SkillsComputersRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["SETTINGS_OUTPUT"] != nil))
  func writesTheMacScreens() async throws {
    let env = ProcessInfo.processInfo.environment
    Typography.registerFonts()
    let output = URL(filePath: try #require(env["SETTINGS_OUTPUT"]))
    let address = try BotroomAddress.parse(try #require(env["SETTINGS_ORIGIN"]), allowLoopbackHTTP: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")), cookie: "fixture", onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    let services = room.services
    for page in [services.tools.workspace.refresh, services.builtInSkills.page.refresh, services.mySkills.page.refresh, services.computers.page.refresh, services.doctor.page(.all).refresh] { await page() }
    let mine = try #require(services.mySkills.value?.live.first)
    await services.mySkills.detail(mine.id).refresh()
    let doctorCase = try #require(services.doctor.cases(.all).first)
    await services.doctor.detail(doctorCase.id).refresh()
    let machine = try #require(services.computers.value?.machines.first)
    let built = try #require(services.builtInSkills.value?.skills.first)
    for scheme in [ColorScheme.light, .dark] {
      try await write("tools", height: 900, scheme, output) { ToolsSettingsView(room: room) }
      try await write("skills", height: 900, scheme, output) { SkillsSettingsView(room: room) }
      try await write("skill-builtin", height: 900, scheme, output) { BuiltInSkillView(store: services.builtInSkills, id: built.id) }
      try await write("skill-own", height: 1500, scheme, output) { MySkillView(room: room, id: mine.id) }
      try await write("skill-new", height: 900, scheme, output) { NewSkillView(room: room, importing: false) }
      try await write("skill-import", height: 560, scheme, output) { NewSkillView(room: room, importing: true) }
      try await write("apps", height: 620, scheme, output) { AppConnectionsView(room: room) }
      try await write("services", height: 1100, scheme, output) { OutsideServicesView(room: room) }
      try await write("connection", height: 320, scheme, output) { ServerConnectionView(page: services.connection) }
      try await write("computers", height: 1500, scheme, output) { ComputersSettingsView(room: room) }
      try await write("computer-add", height: 620, scheme, output) { AddComputerView(room: room) }
      let enrollment = services.computers.enrollment(ComputerPlan(), bots: [])
      await enrollment.make()
      try await write("computer-command", height: 620, scheme, output) {
        Form { ConnectComputerSections(room: room, plan: ComputerPlan(), enrollment: enrollment, details: ComputerPlan().details([]), now: .now, back: {}, done: {}) }.formStyle(.grouped)
      }
      enrollment.discard()
      try await write("computer-ready", height: 480, scheme, output) {
        Form { ReadyComputerSections(store: services.computers, machine: machine, problems: [], done: {}) }.formStyle(.grouped)
      }
      try await write("doctor", height: 900, scheme, output) { DoctorView(room: room) }
      try await write("advanced", height: 900, scheme, output) { AdvancedSettingsView(room: room) }
      try await write("activity", height: 620, scheme, output) { ActivityLogView(page: services.activity) }
      try await write("token", height: 520, scheme, output, stack: false) { NewTokenSheet(room: room) }
    }
  }

  private func write(_ name: String, width: CGFloat = 460, height: CGFloat, _ scheme: ColorScheme, _ output: URL, stack: Bool = true, @ViewBuilder _ view: () -> some View) async throws {
    let preferences = TestPreferences()
    defer { preferences.remove() }
    let content = Group { if stack { NavigationStack { view() } } else { view() } }
    let host = NSHostingView(rootView: content.environment(\.colorScheme, scheme).foregroundStyle(Palette.foreground).tint(Palette.primary).defaultAppStorage(preferences.store))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<15 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    let frame = try #require(host.superview)
    let rep = try #require(frame.bitmapImageRepForCachingDisplay(in: frame.bounds))
    frame.cacheDisplay(in: frame.bounds, to: rep)
    let file = output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png")
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, try #require(rep.cgImage), nil)
    #expect(CGImageDestinationFinalize(destination))
  }
}
#endif

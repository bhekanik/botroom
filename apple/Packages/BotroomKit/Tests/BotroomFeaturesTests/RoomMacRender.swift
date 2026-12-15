#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures
@testable import BotroomRoom

@MainActor @Suite(.serialized) struct RoomMacRender {
  static let bots: [RoomBot] = {
    let people: [(String, ActivityState, String)] = [
      ("ButlerBot", .working, "Filling in the council tax form"), ("PA", .needsYou, "Needs your approval"), ("BudgetBot", .idle, ""),
      ("DevBot", .writing, "Writing a reply…"), ("Researcher", .thinking, "Thinking"), ("Job Finder", .waiting, "Waiting for a reply"),
      ("InvestBot", .dreaming, "Dreaming"), ("AccountantBot", .idle, ""), ("Chef", .failed, "Last run failed"), ("Archivist", .offline, "Offline"),
    ]
    return people.map { name, state, label in
      let id = name.lowercased().replacingOccurrences(of: " ", with: "-")
      return RoomBot(id: id, name: name, face: FaceSeed.face(for: id), state: state, label: label)
    }
  }()

  @Test func aRoomThatOpensLiveKeepsDrawing() {
    let count = FrameCount()
    let host = NSHostingView(rootView: LiveRoomClock(count: count, bots: Self.bots).frame(width: 960, height: 600))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 960, height: 600), styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    defer {
      window.orderOut(nil)
      window.contentView = nil
    }
    window.contentView = host
    window.orderFront(nil)
    RunLoop.main.run(until: Date().addingTimeInterval(0.5))
    let first = count.frames
    RunLoop.main.run(until: Date().addingTimeInterval(2))
    #expect(count.frames - first > 10, "The room drew \(first) frames, then \(count.frames - first) in 2 s")
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["ROOM_OUTPUT"] != nil))
  func writesTheRoomWindowInLightAndDark() async throws {
    Typography.registerFonts()
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["ROOM_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let zone = try #require(TimeZone(identifier: "Europe/London"))
    let day = Date(timeIntervalSince1970: 1_780_000_000 + 11 * 3600)
    let night = Date(timeIntervalSince1970: 1_780_000_000 + 4 * 3600 + 86_400)
    let crowd = (0..<32).map { i in
      RoomBot(id: "bot-\(i)", name: "Bot \(i)", face: FaceSeed.face(for: "bot-\(i)"), state: ActivityState.allCases[i % ActivityState.allCases.count], label: i % 3 == 0 ? "Reading the six listings" : "")
    }
    for (scheme, name) in [(ColorScheme.light, "light"), (.dark, "dark")] {
      try await capture(Self.bots, zone, day, scheme, CGSize(width: 960, height: 600), output.appending(path: "mac-room-day-\(name).png"))
      try await capture(Self.bots, zone, night, scheme, CGSize(width: 960, height: 600), output.appending(path: "mac-room-night-\(name).png"))
      try await capture(crowd, zone, day.addingTimeInterval(86_400 * 2), scheme, CGSize(width: 1440, height: 900), output.appending(path: "mac-room-32-\(name).png"))
      try await capture(Self.bots, zone, day.addingTimeInterval(86_400 * 3), scheme, CGSize(width: 640, height: 400), output.appending(path: "mac-room-smallest-\(name).png"))
    }
  }

  private func capture(_ bots: [RoomBot], _ zone: TimeZone, _ instant: Date, _ scheme: ColorScheme, _ size: CGSize, _ file: URL) async throws {
    let header = RoomHeader(title: nil, summary: RoomHeader.summary(bots, needs: 2))
    let view = RoomView(bots: bots, timeZone: zone, paused: false, header: header, chrome: RoomBots.chrome, instant: instant) { _ in }
      .background(Palette.background)
      .environment(\.colorScheme, scheme)
      .foregroundStyle(Palette.foreground)
    let host = NSHostingView(rootView: view)
    let window = OffscreenWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.setFrame(NSRect(origin: .zero, size: size), display: true)
    window.orderFront(nil)
    for _ in 0..<30 {
      try await Task.sleep(for: .milliseconds(100))
      host.layoutSubtreeIfNeeded()
    }
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    let image = try #require(rep.cgImage)
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
    window.orderOut(nil)
    window.contentView = nil
  }
}

@MainActor final class FrameCount {
  var frames = 0
  func tick() { frames += 1 }
}

struct LiveRoomClock: View {
  let count: FrameCount
  let bots: [RoomBot]
  @State private var model = RoomModel()

  var body: some View {
    TimelineView(RoomSchedule(model: model, frameMs: 1000 / 60, frozen: false, revision: 0)) { timeline in
      let frame = model.frame(now: FaceClock.ms(timeline.date), size: SceneSize(w: 960, h: 600), bots: bots, still: false, lamps: false) { _, text in
        CGSize(width: 22 + Double(text.count) * 7, height: 30)
      }
      let _ = count.tick()
      Text("\(frame.sprites.count)")
    }
  }
}
#endif

import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite struct RosterDesignRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["ROSTER_DESIGN_OUTPUT"] != nil))
  func writesTheRecentRosterRows() throws {
    Typography.registerFonts()
    let directory = URL(filePath: try #require(ProcessInfo.processInfo.environment["ROSTER_DESIGN_OUTPUT"]))
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      let renderer = ImageRenderer(content: comp.environment(\.colorScheme, scheme).environment(\.appReduceMotion, true))
      renderer.scale = 2
      let image = try #require(renderer.cgImage)
      let file = directory.appending(path: "roster-\(scheme == .dark ? "dark" : "light").png")
      let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
      CGImageDestinationAddImage(destination, image, nil)
      #expect(CGImageDestinationFinalize(destination))
      print("Roster source comp: \(file.path)")
    }
  }

  private static let now = Date.now

  private static func bot(_ name: String, color: String, pinned: Bool = false, signal: RosterSignal? = nil, minutesAgo: Double?,
                          preview: String?, activity: BotActivity? = nil) -> RosterBot {
    var bot = RosterBot(id: "comp-\(name)", name: name, face: FaceRecord(body: "blob", color: color, eyes: "pill", eyeScale: 1), activity: activity)
    bot.preview = preview
    bot.roster = RosterPlacement(pinned: pinned, pinOrder: pinned ? 0 : nil, revision: 1,
                                 lastMessageAt: minutesAgo.map { now.addingTimeInterval(-$0 * 60) }, signal: signal,
                                 waiting: activity?.state == "needs-you" ? activity?.label.map { RosterWaiting(label: $0, count: 1, chatId: "comp-\(name)") } : nil)
    return bot
  }

  private var comp: some View {
    let pinned = [Self.bot("ButlerBot", color: "sky", pinned: true, signal: .approval, minutesAgo: 3, preview: "I can book the 9:30 table if you approve.",
                           activity: BotActivity(state: "needs-you", label: "Needs your approval", needsYou: true)),
                  Self.bot("Work PA", color: "magenta", pinned: true, minutesAgo: 60 * 26, preview: "Your notes are tidy.")]
    let recent = [Self.bot("Scout", color: "amber", signal: .input, minutesAgo: 12, preview: "Which city should I search?",
                           activity: BotActivity(state: "needs-you", label: "Needs your answer", needsYou: true)),
                  Self.bot("BudgetBot", color: "teal", signal: .reply, minutesAgo: 1, preview: "The monthly budget is ready."),
                  Self.bot("Researcher", color: "violet", minutesAgo: 40, preview: "Here are the six listings.",
                           activity: BotActivity(state: "working", label: "Reading the six listings")),
                  Self.bot("Mailer", color: "sky", signal: .failure, minutesAgo: 60 * 24 * 3, preview: "The send did not finish.",
                           activity: BotActivity(state: "failed")),
                  Self.bot("Archivist", color: "teal", minutesAgo: 60 * 24 * 40, preview: "Filed."),
                  Self.bot("New bot", color: "magenta", minutesAgo: nil, preview: nil)]
    return VStack(alignment: .leading, spacing: 0) {
      label(Copy.pinnedSection)
      ForEach(pinned) { RosterRow(bot: $0, faceSize: 44).padding(.leading, 20 - RosterRow.dotSlot) }
      label(Copy.recentSection)
      ForEach(recent) { RosterRow(bot: $0, faceSize: 44).padding(.leading, 20 - RosterRow.dotSlot) }
    }
    .padding(.trailing, 16)
    .padding(.vertical, 12)
    .frame(width: 390)
    .background(Palette.background)
    .foregroundStyle(Palette.foreground)
  }

  private func label(_ text: String) -> some View {
    Text(text).font(Typography.caption.weight(.medium)).foregroundStyle(Palette.muted).padding(.leading, 20).padding(.top, 12)
  }
}

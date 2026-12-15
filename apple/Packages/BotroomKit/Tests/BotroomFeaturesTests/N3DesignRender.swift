import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite struct N3DesignRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["N3_DESIGN_OUTPUT"] != nil))
  func writesTheActualNativeFaceSurfaces() throws {
    Typography.registerFonts()
    let directory = URL(filePath: try #require(ProcessInfo.processInfo.environment["N3_DESIGN_OUTPUT"]))
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      for reduced in [false, true] {
        let renderer = ImageRenderer(content: comp
          .environment(\.colorScheme, scheme)
          .environment(\.appReduceMotion, reduced)
          .environment(\.scenePhase, .active))
        renderer.scale = 2
        let image = try #require(renderer.cgImage)
        let file = directory.appending(path: "n3-\(scheme == .dark ? "dark" : "light")-\(reduced ? "reduced" : "motion").png")
        let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, nil)
        #expect(CGImageDestinationFinalize(destination))
        print("N3 source comp: \(file.path)")
      }
    }
  }

  private var comp: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 20) {
        WelcomeFace()
        Text(Copy.productName).font(Typography.display)
      }
      ForEach(["idle", "thinking", "writing", "working", "waiting", "needs-you", "done", "failed", "offline", "dreaming"], id: \.self) { state in
        let bot = RosterBot(id: "comp-\(state)", name: Copy.activityState(state),
                            face: FaceRecord(body: "blob", color: "sky", eyes: "pill", eyeScale: 1),
                            activity: BotActivity(state: state, label: Copy.activityState(state), chatId: "c"))
        HStack(spacing: 20) {
          RosterRow(bot: bot, faceSize: FaceSize.roster).frame(width: 210)
          FacePill(bot: bot).frame(width: 180, alignment: .leading)
          StatusLineFace(bot: bot, activity: bot.activity!, words: Copy.activityState(state), performing: false, live: true)
        }
      }
    }
    .padding(24)
    .background(Palette.background)
    .foregroundStyle(Palette.foreground)
  }
}

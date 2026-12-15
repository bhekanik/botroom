#if os(macOS)
import Foundation
import AppKit
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor
@Suite struct ConversationPreviewRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["CONVERSATION_PREVIEW"] != nil))
  func writesTheConversation() throws {
    Typography.registerFonts()
    let path = try #require(ProcessInfo.processInfo.environment["CONVERSATION_PREVIEW"])
    let page = try #require(TranscriptPage.decode(try Data(contentsOf: URL(filePath: path))))
    let bot = RosterBot(id: "c1f50a9a", name: "N2 Probe", face: FaceRecord(body: "hexagon", color: "indigo", eyes: "pill", eyeScale: 1),
                        activity: BotActivity(state: "writing", label: "Writing a reply…", since: .now.addingTimeInterval(-72), chatId: "c"))
    func column(_ scheme: ColorScheme, width: CGFloat) -> some View {
      VStack(spacing: 10) {
        FacePill(bot: bot).padding(.bottom, 6)
        ForEach(TranscriptRow.rows(page.messages, calendar: .current)) { TranscriptRowView(row: $0, bot: bot) }
        BotBubble(text: "Mercury, Venus and Earth are the first three. Here is the")
        StatusLine(bot: bot, chatId: "c", live: true)
      }
      .padding(16)
      .frame(width: width)
      .background(Palette.background)
      .environment(\.colorScheme, scheme)
    }
    for (name, width) in [("iphone", CGFloat(402)), ("mac", CGFloat(720))] {
      let content = HStack(alignment: .top, spacing: 0) { column(.light, width: width); column(.dark, width: width) }.fixedSize()
      let host = NSHostingView(rootView: content)
      let size = host.fittingSize
      let window = OffscreenWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
      window.contentView = host
      window.orderFront(nil)
      RunLoop.main.run(until: Date().addingTimeInterval(1.5))
      let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: rep)
      window.orderOut(nil)
      let image = try #require(rep.cgImage)
      let out = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../../.build/conversation-preview-\(name).png").standardized
      try FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
      let destination = try #require(CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil))
      CGImageDestinationAddImage(destination, image, nil)
      #expect(CGImageDestinationFinalize(destination))
      print("Conversation preview: \(out.path)")
    }
  }
}
#endif

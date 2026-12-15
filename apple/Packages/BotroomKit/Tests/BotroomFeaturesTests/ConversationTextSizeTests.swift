#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized)
struct ConversationTextSizeTests {
  @Test func theLargeTextRuleHeadingNamesTheBotAndLeavesTheQuestionToTheTitle() throws {
    let data = Data(#"{"data":{"constraintProposals":[{"id":"r1","status":"pending","text":"Keep Fridays free."}]}}"#.utf8)
    let card = try #require(DecisionCardSet.decode(data)?.cards.first)
    let words = CardWords(card: card, bot: "InvestBot")
    #expect(words.eyebrow(for: .large) == "A rule for InvestBot needs your decision")
    #expect(words.eyebrow(for: .accessibility1) == "InvestBot")
    #expect(words.eyebrow(for: .accessibility5) == "InvestBot")
    #expect(words.title == "Keep this rule?")
  }

  @Test func waitingStatusGrowsToFitTheCountOnANarrowScreen() {
    Typography.registerFonts()
    let width: CGFloat = 164
    let label = "Needs you to decide a rule · 2 waiting"
    func height(_ view: some View, width: CGFloat) -> CGFloat {
      let host = NSHostingView(rootView: view.dynamicTypeSize(.accessibility3)
        .frame(width: width).fixedSize(horizontal: false, vertical: true))
      let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: 600),
                                   styleMask: [.borderless], backing: .buffered, defer: false)
      window.contentView = host
      window.orderFront(nil)
      defer { window.orderOut(nil) }
      host.layoutSubtreeIfNeeded()
      return host.fittingSize.height
    }
    func status(_ text: String) -> CGFloat {
      let activity = BotActivity(state: "needs-you", label: text, chatId: "c")
      let bot = RosterBot(id: "pa", name: "PA", activity: activity)
      return height(StatusLine(bot: bot, chatId: "c", live: false), width: width)
    }
    let textWidth = width - FaceSize.status - 12
    let fullText = height(Text(label).font(Typography.body.weight(.medium)), width: textWidth)
    let oneLine = height(Text("Ready").font(Typography.body.weight(.medium)), width: textWidth)
    let short = status("Ready")
    let waiting = status(label)
    #expect(short == max(StatusLine.height, oneLine))
    #expect(waiting > short)
    #expect(waiting >= fullText)
  }

  @Test(arguments: MessageRenderer.allCases)
  func zoomChangesMessagesAndComposerWhileTheRosterKeepsItsSize(renderer: MessageRenderer) async throws {
    Typography.registerFonts()
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let bot = RosterBot(id: "zoom", name: "Zoom fixture")
    let composer = ComposerStore(botId: bot.id, address: try BotroomAddress.parse("zoom.example.com"), cookie: "fixture",
                                 partition: "zoom", storageBase: directory, chatId: { nil }, openChat: { nil }, window: { nil })
    composer.draft = "A draft on the first line.\nA second line stays unsent.\nA third line makes the font height visible."
    defer { composer.invalidate(); try? FileManager.default.removeItem(at: directory) }
    let words = "A long message wraps across several lines so that a larger type size changes its visible height. "
      + "The person can still select these words and read Markdown."
    let views: [AnyView] = [
      AnyView(MessageText(markdown: "# A heading\n\n**A message.** " + words).environment(\.messageRenderer, renderer)),
      AnyView(PersonBubble(text: words, bot: bot)),
      AnyView(ComposerView(composer: composer, bot: bot, connected: false, working: false,
                          modelOverride: nil, modelExplanationPresented: .constant(false))),
      AnyView(RosterRow(bot: bot, faceSize: 44)),
    ]
    var measurements: [[CGFloat]] = []
    for size in [ConversationTextSize.normal, 24, ConversationTextSize.normal] {
      var heights: [CGFloat] = []
      for (index, view) in views.enumerated() {
        let host = NSHostingView(rootView: view
          .environment(\.conversationFont, ConversationTextSize.font(for: size))
          .frame(width: 360).fixedSize(horizontal: false, vertical: true))
        let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 600),
                              styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = host
        window.orderFront(nil)
        try await Task.sleep(for: .milliseconds(100))
        host.layoutSubtreeIfNeeded()
        heights.append(host.fittingSize.height)
        if index == 0, renderer == .textual,
           let directory = ProcessInfo.processInfo.environment["CONVERSATION_ZOOM_SNAPSHOTS"] {
          host.setFrameSize(host.fittingSize)
          host.layoutSubtreeIfNeeded()
          let output = URL(filePath: directory).appending(path: "mac-text-\(size).png")
          try FileManager.default.createDirectory(at: output.deletingLastPathComponent(), withIntermediateDirectories: true)
          let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
          host.cacheDisplay(in: host.bounds, to: bitmap)
          let image = try #require(bitmap.cgImage)
          let destination = try #require(CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil))
          CGImageDestinationAddImage(destination, image, nil)
          #expect(CGImageDestinationFinalize(destination))
        }
        window.orderOut(nil)
        window.contentView = nil
      }
      measurements.append(heights)
    }
    print("MAC-TEXT-ZOOM renderer=\(renderer) heights=\(measurements)")
    for index in 0..<3 {
      #expect(measurements[1][index] > measurements[0][index], "Messages and the multiline composer must grow.")
      #expect(abs(measurements[2][index] - measurements[0][index]) < 1, "Restoring the size must restore the layout.")
    }
    #expect(measurements[1][3] == measurements[0][3], "The roster must keep its own typography.")
  }
}
#endif

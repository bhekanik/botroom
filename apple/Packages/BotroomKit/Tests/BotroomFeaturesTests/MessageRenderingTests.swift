import SwiftUI
import Testing
@testable import BotroomFeatures
@testable import BotroomDesign
#if os(macOS)
import AppKit
#else
import UIKit
#endif

@MainActor @Suite(.serialized) struct MessageRenderingTests {
  nonisolated static let replies = [
    "paragraphs": "## Recommendation\n\n" + Array(repeating: "The quieter option fits the budget and leaves more time together.", count: 12).joined(separator: "\n\n"),
    "headings": "# Heading one\n\nA paragraph with **bold**, *emphasis*, `inline code`, and a [link](https://example.com).\n\n## Heading two\n\nAnother paragraph.\n\n### Heading three\n\nA final paragraph.",
    "lists": "Before the list.\n\n1. First item with enough text to wrap across several lines at a narrow message width.\n2. Second item\n   - Nested item with **bold text**\n   - Another nested item\n3. Final item\n\nAfter the list.",
    "quote": "Before the quote.\n\n> A quoted paragraph with enough text to wrap across several lines in the message.\n>\n> A second paragraph.\n>\n> - A quoted list item\n> - Another item\n\nAfter the quote.",
    "table": "Before the table.\n\n| Option | Travel | Price |\n| :--- | ---: | ---: |\n| Cottage | 45 min | £120 |\n| Hotel | 60 min | £150 |\n\nAfter the table.",
    "code": "Before the code.\n\n```swift\nlet options = [\"cottage\", \"hotel\"]\nfor option in options {\n  print(option)\n}\n```\n\n---\n\nAfter the code."
  ]

  @Test func retainedMessageUpdatesItsContentAndFont() async throws {
    let short = "A **short** reply."
    let long = Array(repeating: "A longer reply with **emphasis** and a [link](https://example.com).", count: 8).joined(separator: "\n\n")
    func content(_ text: String, size: CGFloat, scheme: ColorScheme = .light) -> MessageRenderingContent {
      MessageRenderingContent(text: text, size: size, scheme: scheme)
    }
    #if os(macOS)
    let host = NSHostingView(rootView: content(short, size: 15))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 900), styleMask: [], backing: .buffered, defer: false)
    window.contentView = host
    window.orderBack(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    func height() -> CGFloat { host.fittingSize.height }
    #else
    let host = UIHostingController(rootView: content(short, size: 15))
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 360, height: 900))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil }
    func height() -> CGFloat { host.sizeThatFits(in: CGSize(width: 360, height: CGFloat.greatestFiniteMagnitude)).height }
    #endif
    try await Task.sleep(for: .milliseconds(100))
    let initial = height()
    host.rootView = content(long, size: 15)
    try await Task.sleep(for: .milliseconds(100))
    let longer = height()
    #expect(longer > initial + 100)
    host.rootView = content(long, size: 25)
    try await Task.sleep(for: .milliseconds(100))
    let larger = height()
    #expect(larger > longer)
    host.rootView = content(long, size: 25, scheme: .dark)
    try await Task.sleep(for: .milliseconds(100))
    #expect(abs(height() - larger) < 1)
    host.rootView = content(short, size: 15)
    try await Task.sleep(for: .milliseconds(100))
    #expect(abs(height() - initial) < 1)
  }

  @Test(arguments: replies.keys.sorted())
  func richMarkdownRetainsItsFirstMeasurement(kind: String) async throws {
    Typography.registerFonts()
    let reply = try #require(Self.replies[kind])
    let content = BotBubble(text: reply).frame(width: 360).fixedSize(horizontal: false, vertical: true)
    #if os(macOS)
    let host = NSHostingView(rootView: content)
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 900), styleMask: [], backing: .buffered, defer: false)
    window.contentView = host
    let initial = host.fittingSize.height
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    try await Task.sleep(for: .milliseconds(250))
    let settled = host.fittingSize.height
    if let output = ProcessInfo.processInfo.environment["MESSAGE_LAYOUT_OUTPUT"] {
      host.setFrameSize(NSSize(width: 360, height: settled))
      host.layoutSubtreeIfNeeded()
      if let bitmap = host.bitmapImageRepForCachingDisplay(in: host.bounds) {
        host.cacheDisplay(in: host.bounds, to: bitmap)
        try bitmap.representation(using: .png, properties: [:])?.write(to: URL(filePath: output).appending(path: kind + ".png"))
      }
    }
    #else
    let host = UIHostingController(rootView: content)
    host.safeAreaRegions = []
    let size = CGSize(width: 360, height: CGFloat.greatestFiniteMagnitude)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 360, height: 900))
    window.rootViewController = host
    let initial = host.sizeThatFits(in: size).height
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil }
    try await Task.sleep(for: .milliseconds(250))
    let settled = host.sizeThatFits(in: size).height
    #endif
    print("[message-first-layout] kind=\(kind) initial=\(initial) settled=\(settled)")
    #expect(settled > 80)
    #expect(abs(initial - settled) < 1, "A newly revealed reply must retain its first height.")
  }
}

private struct MessageRenderingContent: View {
  let text: String
  let size: CGFloat
  let scheme: ColorScheme
  var body: some View {
    MessageText(markdown: text)
      .environment(\.conversationFont, .system(size: size))
      .environment(\.colorScheme, scheme)
      .frame(width: 360)
      .fixedSize(horizontal: false, vertical: true)
  }
}

import Foundation
import ImageIO
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures
#if os(macOS)
import AppKit
#else
import UIKit
#endif

@MainActor @Suite(.serialized) struct MessageContentTests {
  @Test func imagesStayBetweenTheirSurroundingWordsWithoutAHiddenLoader() throws {
    let parts = try #require(MessageMarkupMemo.parse("First **paragraph** and a [link](https://example.com).\n\n![A walk](https://images.example.com/walk.png)\n\nAfter the picture.\n\n![A map](https://images.example.com/map.png)"))
    var words: [String] = []
    var images: [String] = []
    var links: [URL] = []
    for part in parts {
      switch part {
      case .text(let text):
        words.append(String(text.characters))
        #expect(text.runs.allSatisfy { $0.imageURL == nil })
        links += text.runs.compactMap(\.link)
      case .image(let url, let alt): images.append("\(url.lastPathComponent):\(alt)")
      }
    }
    #expect(images == ["walk.png:A walk", "map.png:A map"])
    #expect(words.count == 2)
    #expect(words[0].contains("First paragraph"))
    #expect(words[1].contains("After the picture."))
    #expect(links == [URL(string: "https://example.com")!])
    guard case .image = parts[1], case .text = parts[2], case .image = parts[3] else {
      Issue.record("Pictures must keep their place in the message."); return
    }
  }

  @Test(arguments: [false, true])
  func loadingAndFailureKeepTheFirstImageHeight(failure: Bool) async throws {
    Typography.registerFonts()
    let reader = HeldImageRead()
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let profile = ConnectionProfile(address: try BotroomAddress.parse("images-fixture.example.com"), account: Account(id: "media", name: "Media fixture", email: "media@example.com"))
    let room = RoomStore(profile: profile, cookie: "synthetic", cache: RosterCache(base: directory), commands: CommandClient(http: reader), storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    let source = MessageImageSource(raw: "https://images.example.com/walk.png", signatures: ["https://images.example.com/walk.png": "s"])
    let content = MessageImage(source: source, alt: "A walk before lunch")
      .environment(\.messageImageAccess, MessageImageAccess(room: room))
      .frame(width: 320).fixedSize(horizontal: false, vertical: true)
    #if os(macOS)
    let host = NSHostingView(rootView: content)
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 320, height: 700), styleMask: [], backing: .buffered, defer: false)
    window.contentView = host
    let initial = host.fittingSize.height
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    func height() -> CGFloat { host.fittingSize.height }
    #else
    let host = UIHostingController(rootView: content)
    host.safeAreaRegions = []
    let size = CGSize(width: 320, height: CGFloat.greatestFiniteMagnitude)
    let initial = host.sizeThatFits(in: size).height
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 700))
    window.rootViewController = host
    window.makeKeyAndVisible()
    defer { window.isHidden = true; window.rootViewController = nil }
    func height() -> CGFloat { host.sizeThatFits(in: size).height }
    #endif
    for _ in 0..<50 {
      if await reader.requested { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(await reader.requested)
    #expect(initial >= 240)
    #expect(abs(height() - initial) < 1)
    let bytes = try #require(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="))
    let imageSource = try #require(CGImageSourceCreateWithData(bytes as CFData, nil))
    #expect(CGImageSourceCreateImageAtIndex(imageSource, 0, nil) != nil)
    await reader.finish(failure ? nil : bytes)
    try await Task.sleep(for: .milliseconds(300))
    #expect(abs(height() - initial) < 1, "Neither loading nor failure can move the words below the image.")
  }
}

private actor HeldImageRead: HTTPClient {
  var requested = false
  private var continuation: CheckedContinuation<HTTPResult, Never>?
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requested = true
    return await withCheckedContinuation { continuation = $0 }
  }
  func finish(_ data: Data?) {
    continuation?.resume(returning: HTTPResult(status: data == nil ? 503 : 200, headers: ["Content-Type": "image/png"], body: data ?? Data()))
    continuation = nil
  }
}

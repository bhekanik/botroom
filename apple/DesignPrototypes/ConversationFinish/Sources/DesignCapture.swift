#if os(macOS)
import AppKit
import BotroomDesign
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

enum DesignCapture {
  static func render(to path: String) throws {
    NSApplication.shared.setActivationPolicy(.accessory)
    let scheme: ColorScheme = PreviewOptions.value("--theme") == "dark" ? .dark : .light
    let content = Group {
      if PreviewOptions.value("--screen") == "appearance" { DesignAppearance() }
      else { DesignRoom() }
    }.frame(width: 1440, height: 900)
      .environment(\.colorScheme, scheme).dynamicTypeSize(.large)
    let host = NSHostingView(rootView: content)
    let frame = NSRect(x: -20000, y: 0, width: 1440, height: 900)
    let panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isFloatingPanel = true
    panel.contentView = host
    panel.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    panel.orderFront(nil)
    defer { panel.orderOut(nil) }
    RunLoop.main.run(until: Date().addingTimeInterval(0.8))
    host.layoutSubtreeIfNeeded()
    guard let bitmap = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { throw CaptureFailure.bitmap }
    host.cacheDisplay(in: host.bounds, to: bitmap)
    guard let data = bitmap.representation(using: .png, properties: [:]),
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceThumbnailMaxPixelSize: 1440,
      ] as CFDictionary),
      let destination = CGImageDestinationCreateWithURL(URL(filePath: path) as CFURL, UTType.png.identifier as CFString, 1, nil)
    else { throw CaptureFailure.bitmap }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { throw CaptureFailure.write }
    print("Native design content: \(host.bounds.size), PNG: \(image.width)x\(image.height)")
  }

  private enum CaptureFailure: Error { case bitmap, write }
}
#endif

import BotroomCore
import BotroomDesign
import ImageIO
import SwiftUI

extension EnvironmentValues {
  @Entry var messageAttachmentAccess: MessageAttachmentAccess? = nil
}

struct MessageAttachmentAccess: Equatable {
  let composer: ComposerStore
  nonisolated static func == (lhs: Self, rhs: Self) -> Bool { lhs.composer === rhs.composer }
  func data(_ attachment: MessageAttachment) async -> Data? { await composer.attachmentData(attachment) }
}

@MainActor
enum AttachmentThumbnails {
  private final class Held { let image: CGImage; init(_ image: CGImage) { self.image = image } }
  private static let held: NSCache<NSString, Held> = {
    let cache = NSCache<NSString, Held>()
    cache.countLimit = 60
    cache.totalCostLimit = 48 * 1024 * 1024
    return cache
  }()

  static func clear() {
    held.removeAllObjects()
  }

  static func image(_ attachmentId: String) -> CGImage? { held.object(forKey: attachmentId as NSString)?.image }

  static func decode(_ data: Data, attachmentId: String) async -> CGImage? {
    let interval = BotroomLog.signposter.beginInterval("thumbnail-decode")
    let decoded = await Task.detached(priority: .userInitiated) { () -> CGImage? in
      guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
      return CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: 800,
      ] as CFDictionary)
    }.value
    BotroomLog.signposter.endInterval("thumbnail-decode", interval)
    if let decoded {
      let cost = max(1, decoded.bytesPerRow * decoded.height)
      held.setObject(Held(decoded), forKey: attachmentId as NSString, cost: cost)
    }
    return decoded
  }
}

struct AttachmentThumbnail: View {
  let attachment: MessageAttachment
  let load: (MessageAttachment) async -> Data?
  @State private var image: CGImage?
  @State private var failed = false
  @State private var attempt = 0

  private struct LoadKey: Hashable {
    let id: String
    let attempt: Int
  }

  var body: some View {
    Color.clear
      .overlay {
        if let shown = image ?? AttachmentThumbnails.image(attachment.id) {
          Image(decorative: shown, scale: 1).resizable().scaledToFill()
        } else if failed {
          Button {
            Haptics.play(.tap)
            attempt &+= 1
          } label: {
            VStack(spacing: 4) {
              Image(systemName: "arrow.clockwise").font(.system(size: 15, weight: .medium)).foregroundStyle(Palette.muted)
              Text(attachment.name).font(Typography.caption).foregroundStyle(Palette.muted).lineLimit(1).truncationMode(.middle)
            }
            .padding(8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
          }
          .buttonStyle(TactilePressStyle(scale: 0.96))
          .accessibilityLabel("Retry loading \(attachment.name)")
        } else {
          SkeletonBar(width: nil, height: 240, cornerRadius: 0)
        }
      }
      .background(Palette.accent)
      .clipped()
      .task(id: LoadKey(id: attachment.id, attempt: attempt)) {
        failed = false
        image = AttachmentThumbnails.image(attachment.id)
        guard image == nil else { return }
        guard let data = await load(attachment), let decoded = await AttachmentThumbnails.decode(data, attachmentId: attachment.id) else {
          if !Task.isCancelled { failed = true }
          return
        }
        if !Task.isCancelled { image = decoded }
      }
  }
}

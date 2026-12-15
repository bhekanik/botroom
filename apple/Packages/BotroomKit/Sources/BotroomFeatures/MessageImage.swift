import BotroomCore
import BotroomDesign
import ImageIO
import SwiftUI

extension EnvironmentValues {
  @Entry var messageImageAccess: MessageImageAccess? = nil
}

struct MessageImageAccess: Equatable {
  let room: RoomStore
  nonisolated static func == (lhs: Self, rhs: Self) -> Bool { lhs.room === rhs.room }
  func image(_ source: MessageImageSource) async throws(MessageMediaFailure) -> Data { try await room.readMessageImage(source) }
}

struct MessageImage: View {
  let source: MessageImageSource
  let alt: String
  @Environment(\.messageImageAccess) private var access
  @Environment(\.openURL) private var openURL
  @State private var image: CGImage?
  @State private var failed = false
  @State private var attempt = 0

  private struct LoadKey: Hashable {
    let source: MessageImageSource
    let attempt: Int
  }

  private var name: String { alt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Image" : alt }
  private var unavailable: Bool { failed || source.proxyPath == nil || access == nil }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      MessageImageFrame {
        Group {
          if let image {
            Button {
              Haptics.play(.tap)
              openOriginal()
            } label: {
              Image(decorative: image, scale: 1).resizable().scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .buttonStyle(TactilePressStyle(scale: 0.99)).accessibilityLabel("Open original: \(name)")
          } else if unavailable {
            VStack(spacing: 8) {
              Label("Image unavailable", systemImage: "photo").foregroundStyle(Palette.muted)
              HStack(spacing: 12) {
                if source.proxyPath != nil && access != nil {
                  Button(Copy.tryAgain) {
                    Haptics.play(.tap)
                    attempt &+= 1
                  }
                  .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 8))
                  .foregroundStyle(Palette.foreground)
                  .frame(minHeight: 44)
                  .accessibilityIdentifier("conversation.image.retry")
                }
                if source.original != nil {
                  Button("Open original") {
                    Haptics.play(.tap)
                    openOriginal()
                  }
                  .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 8))
                  .foregroundStyle(Palette.info)
                  .frame(minHeight: 44)
                }
              }
            }
            .font(Typography.caption).frame(maxWidth: .infinity, maxHeight: .infinity)
          } else {
            ZStack {
              SkeletonBar(width: nil, height: 360, cornerRadius: 12)
              Text("Loading image…").font(Typography.caption).foregroundStyle(Palette.muted).accessibilityLabel("Loading \(name)")
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
          }
        }
      }
      .background(Palette.background)
      .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.border, style: StrokeStyle(lineWidth: 1, dash: unavailable ? [5, 4] : [])))
      Text(name).font(Typography.caption).foregroundStyle(Palette.muted)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("conversation.image")
    .task(id: LoadKey(source: source, attempt: attempt)) {
      image = nil
      failed = false
      guard source.proxyPath != nil, let access else { return }
      do {
        let bytes = try await access.image(source)
        let decoded = await MessageImageDecoder.shared.decode(bytes)
        guard !Task.isCancelled else { return }
        image = decoded
        failed = decoded == nil
      } catch {
        if !Task.isCancelled { failed = true }
      }
    }
  }

  private func openOriginal() { if let url = source.original { openURL(url) } }
}

struct MessageImageFrame: Layout {
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = max(0, proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? 320)
    return CGSize(width: width, height: min(360, width * 0.75))
  }
  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for view in subviews { view.place(at: bounds.origin, anchor: .topLeading, proposal: ProposedViewSize(bounds.size)) }
  }
}

private actor MessageImageDecoder {
  static let shared = MessageImageDecoder()
  func decode(_ data: Data) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                  kCGImageSourceCreateThumbnailWithTransform: true,
                                  kCGImageSourceShouldCacheImmediately: true,
                                  kCGImageSourceThumbnailMaxPixelSize: 1440]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }
}

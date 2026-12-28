import BotroomCore
import BotroomDesign
import SwiftUI

struct AttachmentStrip: View {
  struct Contents: Equatable {
    let items: [DraftAttachment]
    let preparing: Bool
    let removed: DraftAttachment?
    let problem: AttachmentProblem?
    let dismissible: Bool
    let needsWords: Bool

    @MainActor init?(_ composer: ComposerStore) {
      let files = composer.attachments
      guard !files.isEmpty || files.problem != nil || files.removed != nil else { return nil }
      items = files.items
      preparing = files.preparing > 0
      removed = files.removed
      problem = files.problem ?? files.failure
      dismissible = files.problem != nil
      needsWords = !files.isEmpty && files.allReady && composer.trimmedIsEmpty
    }
  }

  let composer: ComposerStore
  let contents: Contents
  private var attachments: DraftAttachments { composer.attachments }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !contents.items.isEmpty || contents.preparing {
        ScrollView(.horizontal) {
          HStack(spacing: 8) {
            ForEach(contents.items) { item in
              AttachmentChip(item: item, load: { await composer.attachmentData($0) }, retry: { attachments.retry(item.id) }, remove: { attachments.remove(item.id) })
            }
            if contents.preparing { AttachmentPreparingChip() }
          }
        }
        .scrollIndicators(.hidden)
        .defaultScrollAnchor(.trailing, for: .sizeChanges)
        .contentMargins(.horizontal, 10, for: .scrollContent)
      }
      if let removed = contents.removed {
        HStack(spacing: 10) {
          Text("Removed \(removed.name)")
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
            .lineLimit(1)
            .truncationMode(.middle)
          Spacer(minLength: 0)
          Button("Keep") { attachments.keepRemoved() }
            .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 6))
            .font(Typography.caption.weight(.medium))
            .foregroundStyle(Palette.primary)
            .frame(minHeight: CardLayout.isPhone ? 44 : 24)
            .contentShape(Rectangle())
            .accessibilityIdentifier("composer.attachment.keep")
        }
        .padding(.horizontal, 14)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composer.attachment.removed")
      }
      if let note {
        HStack(spacing: 0) {
          Text(note.words)
            .font(Typography.caption)
            .foregroundStyle(note.isProblem ? Palette.destructive : Palette.muted)
            .lineLimit(3)
            .accessibilityIdentifier("composer.attachments.note")
          if contents.dismissible {
            Spacer(minLength: 0)
            DismissCross(identifier: "composer.attachments.dismiss") { attachments.dismissProblem() }
          }
        }
        .padding(.horizontal, 14)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer.attachments")
  }

  private var note: (words: String, isProblem: Bool)? {
    if let problem = contents.problem { return (Copy.attachmentProblem(problem), true) }
    if contents.needsWords { return (Copy.filesNeedWords, false) }
    return nil
  }
}

struct AttachmentChip: View {
  let item: DraftAttachment
  let load: (MessageAttachment) async -> Data?
  let retry: () -> Void
  let remove: () -> Void

  #if os(iOS)
  private static let target: CGFloat = 44
  #else
  private static let target: CGFloat = 28
  #endif

  var body: some View {
    HStack(spacing: 10) {
      tile
      VStack(alignment: .leading, spacing: 1) {
        Text(item.name).font(Typography.caption).foregroundStyle(Palette.foreground).lineLimit(1).truncationMode(.middle)
        Text(status).font(Typography.caption).foregroundStyle(item.state == .failed ? Palette.destructive : Palette.muted).lineLimit(1)
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("composer.attachment.\(item.state.rawValue)")
      HStack(spacing: 0) {
        if item.state == .failed {
          Button(action: retry) {
            Image(systemName: "arrow.clockwise").font(.system(size: 13, weight: .semibold)).frame(width: Self.target, height: Self.target).contentShape(Rectangle())
          }
          .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 24)).foregroundStyle(Palette.foreground)
          .help(Copy.retryUpload(item.name)).accessibilityLabel(Copy.retryUpload(item.name)).accessibilityIdentifier("composer.attachment.retry")
        }
        Button(action: remove) {
          Image(systemName: "xmark").font(.system(size: 12, weight: .semibold)).frame(width: Self.target, height: Self.target).contentShape(Rectangle())
        }
        .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 24)).foregroundStyle(Palette.muted)
        .help(Copy.removeFile(item.name)).accessibilityLabel(Copy.removeFile(item.name)).accessibilityIdentifier("composer.attachment.remove")
      }
    }
    .padding(.leading, 6).padding(.trailing, 2)
    .frame(height: 56)
    .frame(maxWidth: 264)
    .background(Palette.background, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.border, lineWidth: 0.5))
  }

  private var tile: some View {
    ZStack {
      if item.isPhoto {
        AttachmentThumbnail(attachment: item.message, load: load)
      } else {
        Palette.accent
        Image(systemName: "doc.text").font(.system(size: 17)).foregroundStyle(Palette.muted).opacity(item.state == .uploading ? 0 : 1)
      }
      if isMoving {
        Palette.background.opacity(0.55)
        if item.state == .uploading { Image(systemName: "arrow.up").font(.system(size: 14, weight: .medium)).foregroundStyle(Palette.muted) }
      }
    }
    .frame(width: 44, height: 44)
    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
    .accessibilityHidden(true)
  }

  private var isMoving: Bool { item.state == .uploading || item.state == .waiting }

  private var status: String {
    switch item.state {
    case .waiting: Copy.uploadWaiting
    case .uploading: Copy.uploading
    case .failed: Copy.uploadFailed
    case .ready:
      if item.truncated { Copy.textShortened }
      else if item.resized { Copy.resizedToFit }
      else { item.byteCount.formatted(.byteCount(style: .file)) }
    }
  }
}

private struct AttachmentPreparingChip: View {
  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: "doc").font(.system(size: 15)).foregroundStyle(Palette.muted).accessibilityHidden(true)
      Text(Copy.preparingFile).font(Typography.caption).foregroundStyle(Palette.muted)
    }
    .padding(.horizontal, 16)
    .frame(height: 56)
    .background(Palette.background, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.border, lineWidth: 0.5))
  }
}

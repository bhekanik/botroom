import BotroomCore
import BotroomDesign
import SwiftUI

struct MessageAttachments: View {
  let attachments: [MessageAttachment]
  @Environment(\.messageAttachmentAccess) private var access

  private var photos: [MessageAttachment] { attachments.filter { $0.isPhoto && $0.isAvailable } }
  private var others: [MessageAttachment] { attachments.filter { !($0.isPhoto && $0.isAvailable) } }

  var body: some View {
    VStack(alignment: .trailing, spacing: 6) {
      if photos.count == 1 {
        photo(photos[0]).frame(width: 240, height: 180)
      } else if !photos.isEmpty {
        Grid(horizontalSpacing: 6, verticalSpacing: 6) {
          ForEach(Array(stride(from: 0, to: photos.count, by: 2)), id: \.self) { start in
            GridRow {
              if start + 1 < photos.count {
                photo(photos[start]).frame(width: 117, height: 117)
                photo(photos[start + 1]).frame(width: 117, height: 117)
              } else {
                photo(photos[start]).frame(width: 240, height: 117).gridCellColumns(2)
              }
            }
          }
        }
      }
      ForEach(others) { file in
        HStack(spacing: 10) {
          Image(systemName: file.isPhoto ? "photo" : "doc.text").font(.system(size: 17)).foregroundStyle(Palette.muted).frame(width: 24)
          VStack(alignment: .leading, spacing: 1) {
            Text(file.name).font(Typography.caption).foregroundStyle(Palette.foreground).lineLimit(1).truncationMode(.middle)
            Text(file.isAvailable ? file.bytes.formatted(.byteCount(style: .file)) : Copy.fileGone).font(Typography.caption).foregroundStyle(Palette.muted)
          }
        }
        .padding(.leading, 12).padding(.trailing, 16).padding(.vertical, 10)
        .background(Palette.accent, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .frame(maxWidth: 280, alignment: .trailing)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("conversation.attachment")
      }
    }
  }

  private func photo(_ attachment: MessageAttachment) -> some View {
    AttachmentThumbnail(attachment: attachment) { await access?.data($0) }
      .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
      .accessibilityElement()
      .accessibilityAddTraits(.isImage)
      .accessibilityLabel(Copy.photoNamed(attachment.name))
      .accessibilityIdentifier("conversation.attachment")
  }
}

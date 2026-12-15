import BotroomCore
import BotroomDesign
import SwiftUI

struct TranscriptWorkRow: View {
  let work: TranscriptWork
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Image(systemName: "chevron.right").font(.caption.weight(.semibold))
        Text(work.summary).fixedSize(horizontal: false, vertical: true)
      }
      .font(ConversationAppearance.caption)
      .foregroundStyle(Palette.muted)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(work.summary)
    .accessibilityHint("Opens How was this done?")
    .accessibilityIdentifier("conversation.work")
  }
}

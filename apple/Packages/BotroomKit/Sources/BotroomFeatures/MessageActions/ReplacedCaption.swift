import BotroomCore
import BotroomDesign
import SwiftUI

struct ReplacedCaption: View {
  let message: TranscriptMessage
  let replacement: MessageReplacement
  let reveal: (MessageReference) -> Void

  var body: some View {
    HStack(spacing: 4) {
      Text(message.speaker == .person ? "Replaced by your edit" : "Replaced by a newer reply")
      if let newer = replacement.newer {
        Text("·").accessibilityHidden(true)
        Button { reveal(newer) } label: {
          Text("Show newer").underline().frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("message.showNewer")
      }
    }
    .font(ConversationAppearance.caption).foregroundStyle(Palette.muted)
    .frame(maxWidth: .infinity, alignment: message.speaker == .person ? .trailing : .leading)
  }
}

struct EditedCaption: View {
  var body: some View {
    Text("Edited").font(ConversationAppearance.caption).foregroundStyle(Palette.muted)
      .frame(maxWidth: .infinity, alignment: .trailing)
  }
}

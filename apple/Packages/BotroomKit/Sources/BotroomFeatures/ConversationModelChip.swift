import BotroomCore
import BotroomDesign
import SwiftUI

struct ConversationModelChip: View {
  let model: ConversationModelOverride
  @Binding var isPresented: Bool

  var body: some View {
    HStack {
      Button { isPresented = true } label: {
        HStack(spacing: 6) {
          Text(model.name).lineLimit(1).truncationMode(.middle)
          Image(systemName: "chevron.down").imageScale(.small).accessibilityHidden(true)
        }
        .font(Typography.caption).foregroundStyle(Palette.muted)
        .padding(.horizontal, 12).padding(.vertical, 7)
        .background(Palette.accent, in: Capsule())
        .frame(minHeight: 44).contentShape(Capsule())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(Copy.conversationModelLabel(model.name))
      .accessibilityHint("Opens the model list")
      .accessibilityIdentifier("composer.modelOverride")
      Spacer(minLength: 0)
    }
  }
}

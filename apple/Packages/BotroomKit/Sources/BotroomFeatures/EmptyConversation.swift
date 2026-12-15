import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

extension EnvironmentValues {
  @Entry var conversationStarterAccess: ConversationStarterAccess? = nil
}

struct ConversationStarterAccess: Equatable {
  let room: RoomStore
  let composer: ComposerStore
  nonisolated static func == (lhs: Self, rhs: Self) -> Bool { lhs.room === rhs.room && lhs.composer === rhs.composer }
}

struct EmptyConversation: View {
  let bot: RosterBot
  @Environment(\.conversationStarterAccess) private var access

  private var choices: [ConversationStarter] {
    access?.room.conversationContext(forBot: bot.id)?.starters ?? ConversationStarter.generic
  }

  var body: some View {
    ScrollView {
      VStack(spacing: 24) {
        VStack(spacing: 18) {
          RosterFace(bot: bot, size: FaceSize.hero)
          Text(Copy.conversationEmpty(bot.name))
            .font(Typography.display).multilineTextAlignment(.center)
        }
        VStack(spacing: 8) {
          ForEach(choices) { starter in
            Button {
              Haptics.play(.tap)
              access?.composer.useStarter(starter)
            } label: {
              HStack(spacing: 12) {
                Text(starter.label).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Image(systemName: "arrow.up.left").font(.system(size: 13, weight: .medium))
                  .foregroundStyle(Palette.muted).accessibilityHidden(true)
              }
              .font(Typography.body).foregroundStyle(Palette.foreground)
              .padding(.horizontal, 20).padding(.vertical, 12).frame(minHeight: 44)
              .background(Palette.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
              .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Palette.border.opacity(0.65), lineWidth: 0.75))
              .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            }
            .buttonStyle(TactilePressStyle(scale: 0.98, hoverCornerRadius: 20, hoverOpacity: 0.45))
            .disabled(access == nil)
            .accessibilityHint("Adds this to your message without sending: \(starter.prompt)")
            .accessibilityIdentifier("conversation.starter.\(starter.id)")
          }
        }
      }
      .frame(maxWidth: 420).padding(.horizontal, 24).padding(.vertical, 24)
      .frame(maxWidth: .infinity)
    }
    .defaultScrollAnchor(.center, for: .alignment)
    .scrollContentBackground(.hidden)
    .background(Palette.background)
    .accessibilityIdentifier("conversation.empty")
  }
}

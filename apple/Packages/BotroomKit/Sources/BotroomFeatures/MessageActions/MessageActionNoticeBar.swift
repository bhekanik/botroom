import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct MessageActionNoticeBar: View {
  let context: MessageActionContext
  @State private var undoing = false
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @ReducedMotion private var reduceMotion

  var body: some View {
    VStack(spacing: 0) {
      if let notice = context.desk.notice {
        let hasAction = notice.follow != nil || notice.retry != nil || notice.undoModel
        HStack(spacing: 8) {
          Text(notice.text).font(Typography.meta).foregroundStyle(Palette.foreground)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("message.notice")
          Spacer(minLength: 0)
          if let follow = notice.follow {
            button(follow.label) { context.desk.opening = follow.tab; dismiss() }
          } else if let message = notice.retry {
            button(Copy.tryAgain) { dismiss(); context.saveToLibrary(message) }
          } else if notice.undoModel {
            button(undoing ? "Undoing…" : "Undo") { undoModel() }.disabled(undoing)
          }
          Button(action: dismiss) {
            Image(systemName: "xmark")
              .font(.system(size: 12, weight: .medium))
              .foregroundStyle(Palette.muted)
              .frame(minWidth: 44, minHeight: 44)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Dismiss")
          .accessibilityIdentifier("message.notice.dismiss")
        }
        .padding(.leading, 14).padding(.trailing, 4).padding(.vertical, 4).frame(minHeight: 44)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border, lineWidth: 1))
        .padding(.horizontal, 16).padding(.bottom, 4)
        .frame(maxWidth: ConversationAppearance.width)
        .frame(maxWidth: .infinity)
        .transition(.opacity)
        .task(id: notice.id) {
          guard !voiceOver else { return }
          try? await Task.sleep(for: .seconds(hasAction ? 8 : 3))
          if !Task.isCancelled, !undoing { dismiss() }
        }
      }
    }
    .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: context.desk.notice)
  }

  private func undoModel() {
    guard !undoing else { return }
    undoing = true
    let target = ModelsTarget.chat(context.chatId)
    Task {
      defer { undoing = false }
      guard context.room.models.undo?.target == target else {
        context.desk.notice = MessageActionNotice(text: "Couldn’t undo the model change.")
        return
      }
      if await context.room.models.undoLast() {
        dismiss()
      } else {
        let message = context.room.models.error(for: target) ?? "Couldn’t undo the model change."
        context.desk.notice = MessageActionNotice(text: message)
      }
    }
  }

  private func button(_ label: String, _ run: @escaping () -> Void) -> some View {
    Button(label, action: run)
      .buttonStyle(.plain).font(Typography.meta.weight(.medium)).foregroundStyle(Palette.primary)
      .padding(.horizontal, 8).frame(minHeight: 44).contentShape(Rectangle())
      .accessibilityIdentifier("message.notice.action")
  }

  private func dismiss() { context.desk.notice = nil }
}

import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct TranscriptControls: View {
  let actions: MessageActionContext?
  let showingStatus: Bool
  let showJump: Bool
  let newBelow: Bool
  let jump: () -> Void
  @ReducedMotion private var reduceMotion

  var body: some View {
    VStack(alignment: .trailing, spacing: 0) {
      if let actions {
        MessageActionNoticeBar(context: actions)
          .padding(.bottom, showingStatus && !showJump ? StatusLine.height + 24 : 0)
          .animation(reduceMotion ? nil : TactileMotion.change(reduced: false), value: showingStatus)
      }
      if showJump {
        JumpToLatest(newBelow: newBelow, action: jump)
          .padding(.trailing, 16).padding(.bottom, 12)
          .transition(reduceMotion ? .opacity : .offset(y: 8).combined(with: .opacity))
      }
    }
    .animation(TactileMotion.change(reduced: reduceMotion), value: showJump)
  }
}

struct MessageActionNoticeBar: View {
  let context: MessageActionContext
  @State private var undoing: UUID?
  @Environment(\.dynamicTypeSize) private var textSize
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @ReducedMotion private var reduceMotion

  var body: some View {
    VStack(spacing: 0) {
      if let notice = context.desk.notice {
        let hasAction = notice.follow != nil || notice.retry != nil || notice.undoModel
        let layout = textSize.isAccessibilitySize
          ? AnyLayout(VStackLayout(alignment: .trailing, spacing: 4))
          : AnyLayout(HStackLayout(spacing: 8))
        layout {
          let message = Text(notice.text).font(Typography.meta).foregroundStyle(Palette.foreground)
            .fixedSize(horizontal: false, vertical: true)
            .contentTransition(.opacity)
            .accessibilityIdentifier("message.notice")
          ViewThatFits(in: .vertical) {
            message
            ScrollView { message }
          }
          HStack(spacing: 8) {
            if let follow = notice.follow {
              button(follow.label) { context.desk.opening = follow.tab; dismiss() }
            } else if let message = notice.retry {
              button(Copy.tryAgain) { dismiss(); context.saveToLibrary(message) }
            } else if notice.undoModel {
              button(undoing == notice.id ? "Undoing…" : "Undo") { undoModel(notice.id) }.disabled(undoing != nil)
            }
            Button(action: dismiss) {
              Image(systemName: "xmark")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Palette.muted)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(TactileIconStyle())
            .accessibilityLabel("Dismiss")
            .accessibilityIdentifier("message.notice.dismiss")
          }
          .layoutPriority(1)
        }
        .padding(.leading, 14).padding(.trailing, 4).padding(.vertical, 4).frame(minHeight: 44)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border, lineWidth: 1))
        .shadow(color: .black.opacity(0.09), radius: 6, y: 2)
        .padding(.horizontal, 16).padding(.bottom, 4)
        .frame(maxWidth: ConversationAppearance.width)
        .frame(maxWidth: .infinity)
        .transition(reduceMotion ? .opacity : .offset(y: 6).combined(with: .opacity))
        .task(id: notice.id) {
          guard !voiceOver else { return }
          try? await Task.sleep(for: .seconds(hasAction ? 8 : 3))
          if !Task.isCancelled, undoing != notice.id, context.desk.notice?.id == notice.id { dismiss() }
        }
      }
    }
    .animation(TactileMotion.change(reduced: reduceMotion), value: context.desk.notice)
  }

  private func undoModel(_ id: UUID) {
    guard undoing == nil else { return }
    undoing = id
    let target = ModelsTarget.chat(context.chatId)
    Task {
      defer { undoing = nil }
      guard context.room.models.undo?.target == target else {
        context.desk.notice = MessageActionNotice(text: "Couldn’t undo the model change.")
        return
      }
      let restored = await context.room.models.undoLast()
      guard context.desk.notice?.id == id else { return }
      if restored {
        dismiss()
      } else {
        let message = context.room.models.error(for: target) ?? "Couldn’t undo the model change."
        context.desk.notice = MessageActionNotice(text: message)
      }
    }
  }

  private func button(_ label: String, _ run: @escaping () -> Void) -> some View {
    Button(action: run) {
      Text(label).font(Typography.meta.weight(.medium)).foregroundStyle(Palette.primary)
        .padding(.horizontal, 8).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }
    .buttonStyle(TactilePressStyle())
    .accessibilityIdentifier("message.notice.action")
  }

  private func dismiss() { context.desk.notice = nil }
}

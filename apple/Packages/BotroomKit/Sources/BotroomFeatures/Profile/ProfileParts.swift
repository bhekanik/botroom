import BotroomCore
import BotroomDesign
import SwiftUI

struct ProfileProblemText: View {
  let message: String
  init(_ message: String) { self.message = message }

  var body: some View {
    Text(message).font(Typography.meta).foregroundStyle(Palette.destructive)
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityIdentifier("profile.problem")
  }
}

struct ProfileRow<Trailing: View>: View {
  let label: String
  var help: String?
  var problem: String?
  var destructive = false
  @ViewBuilder var trailing: () -> Trailing
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
    layout {
      VStack(alignment: .leading, spacing: 3) {
        Text(label).font(Typography.body).foregroundStyle(destructive ? Palette.destructive : Palette.foreground)
        if let problem { ProfileProblemText(problem) }
        else if let help { Text(help).font(Typography.meta).foregroundStyle(Palette.muted).lineLimit(3) }
      }
      .multilineTextAlignment(.leading)
      if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
      trailing()
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.vertical, 2)
    .contentShape(Rectangle())
  }
}

extension ProfileRow where Trailing == EmptyView {
  init(label: String, help: String? = nil, problem: String? = nil, destructive: Bool = false) {
    self.init(label: label, help: help, problem: problem, destructive: destructive) { EmptyView() }
  }
}

struct ProfileRows<Content: View>: View {
  @ViewBuilder var content: () -> Content

  var body: some View {
    #if os(iOS)
    Group(content: content).listRowBackground(Palette.card)
    #else
    Group(content: content)
    #endif
  }
}

struct ActionLabel: View {
  let words: String
  @Environment(\.isEnabled) private var isEnabled
  init(_ words: String) { self.words = words }

  var body: some View {
    Text(words).foregroundStyle(isEnabled ? Palette.foreground : Palette.muted.opacity(0.6))
  }
}

struct ProfileChevron: View {
  var body: some View {
    Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Palette.muted).accessibilityHidden(true)
  }
}

struct ProfileNoticeBar: View {
  let store: BotProfileStore

  var body: some View {
    if let notice = store.notice {
      NoticeBar(words: notice.words, canUndo: store.canChange, undo: notice.canUndo ? { Task { await store.undoLast() } } : nil) { store.dismissNotice() }
        .task(id: notice) { AccessibilityNotification.Announcement(notice.words).post() }
    }
  }
}

struct NoticeBar: View {
  let words: String
  var canUndo = false
  var undo: (() -> Void)?
  let dismiss: () -> Void

  var body: some View {
    HStack(spacing: 12) {
      Text(words).font(Typography.meta).lineLimit(2).accessibilityIdentifier("profile.notice")
      Spacer(minLength: 8)
      if let undo {
        Button("Undo") {
          Haptics.play(.tap)
          undo()
        }
          .font(Typography.meta.weight(.semibold))
          .buttonStyle(TactilePressStyle(scale: 0.95, hoverCornerRadius: 8))
          .foregroundStyle(Palette.primary)
          .frame(minHeight: 32)
          .disabled(!canUndo)
          .accessibilityIdentifier("profile.undo")
      }
      Button {
        Haptics.play(.soft)
        dismiss()
      } label: {
        Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).frame(width: 32, height: 32).contentShape(Rectangle())
      }
      .buttonStyle(TactileIconStyle(scale: 0.88, hoverSize: 28))
      .foregroundStyle(Palette.muted)
      .accessibilityLabel("Dismiss")
    }
    .padding(.leading, 16).padding(.trailing, 6).padding(.vertical, 6)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 16))
    .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Palette.border))
    .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 8)
    .background { ConversationComposerBackground() }
  }
}

struct ProfileSheetFrame: ViewModifier {
  let title: String
  func body(content: Content) -> some View {
    content
      .formStyle(.grouped)
      .navigationTitle(title)
      #if os(iOS)
      .scrollContentBackground(.hidden)
      .background(Palette.background)
      .navigationBarTitleDisplayMode(.inline)
      #endif
  }
}

extension View {
  func profileSheet(_ title: String) -> some View { modifier(ProfileSheetFrame(title: title)) }

  @ViewBuilder func profileSheetSize(height: CGFloat = 520) -> some View {
    #if os(macOS)
    frame(width: 460, height: height)
    #else
    self
    #endif
  }
}

func ownerOnlyLine(_ profile: BotProfile) -> String { "Only \(profile.access?.owner ?? "the bot’s owner") can change this." }

func sharingLine(_ access: BotAccess) -> String? {
  if !access.mine { return access.owner.map { "Shared by \($0)" } ?? "Shared with you" }
  let names = access.sharedWith.compactMap(\.name)
  return names.isEmpty ? nil : "Shared with \(names.joined(separator: ", "))"
}

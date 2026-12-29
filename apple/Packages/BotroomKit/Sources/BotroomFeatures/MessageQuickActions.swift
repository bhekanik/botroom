import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

let messageReactionChoices = [("👍", "Thumbs up"), ("❤️", "Heart"), ("😂", "Laugh"), ("😮", "Surprise"), ("😢", "Sad"), ("🙏", "Thanks")]

extension View {
  func messageContextMenu<Items: View>(@ViewBuilder _ items: () -> Items) -> some View {
    #if os(iOS)
    padding(.horizontal, 10)
      .background(Palette.background)
      .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 12))
      .contextMenu(menuItems: items)
      .padding(.horizontal, -10)
    #else
    contextMenu(menuItems: items)
    #endif
  }
}

struct MessageQuickActions: View {
  let message: TranscriptMessage
  let store: MessageInteractionStore?
  let copies: MessageCopyFeedback
  let reply: () -> Void
  let details: () -> Void
  var listen: (() -> Void)? = nil
  var isReading: () -> Bool = { false }
  var listenState: (() -> ReplyReader.State)? = nil
  var listenBlocked = false
  var showsDetails = true
  var saw: (() -> Void)? = nil
  var writable = true
  var canReact: Bool? = nil
  var replyLocked = false
  var trailing: Bool? = nil
  var extra: [MessageActionItem] = []
  var presentationChanged: (Bool) -> Void = { _ in }
  private var alignsTrailing: Bool { trailing ?? (message.speaker == .person) }
  private var allowsReaction: Bool { Self.allowsReaction(for: message.speaker, override: canReact) }

  static func allowsReaction(for speaker: TranscriptMessage.Speaker, override: Bool? = nil) -> Bool {
    override ?? (speaker == .bot)
  }
  @State private var choosing = false
  @State private var fullEmoji = false
  @State private var expandEmoji = false
  @ReducedMotion private var reduceMotion

  var body: some View {
    ScrollView(.horizontal) {
    HStack(spacing: 2) {
      let receipt = copies.receipt.flatMap { $0.id == message.id ? $0 : nil }
      action(receipt.map { $0.copied ? "Copied" : "Couldn’t copy" } ?? "Copy",
             receipt.map { $0.copied ? "checkmark" : "exclamationmark.circle" } ?? "doc.on.doc",
             highlighted: receipt != nil) { copies.copy(message) }
        .animation(TactileMotion.change(reduced: reduceMotion), value: receipt)
      if let listen {
        let state = listenState?() ?? (isReading() ? .playing : .idle)
        if case .resume(let seconds) = state {
          Button {
            Haptics.play(.tap)
            listen()
          } label: {
            HStack(spacing: 4) {
              Image(systemName: "play.fill")
                .font(.system(size: 10, weight: .semibold))
              Text("Resume \(ReadAloudState.formatClock(seconds))")
                .font(Typography.caption.weight(.medium))
                .monospacedDigit()
            }
            .foregroundStyle(Palette.foreground)
            .padding(.horizontal, 9)
            .frame(minHeight: 28)
            .background(Palette.accent, in: Capsule())
            .frame(minHeight: actionHeight)
            .contentShape(Rectangle())
          }
          .buttonStyle(TactilePressStyle(scale: 0.94, pressedOpacity: 0.85))
          .disabled(listenBlocked)
          .help(ReplyReader.label(state))
          .accessibilityLabel(ReplyReader.label(state))
        } else {
          let active = state == .playing || state == .paused || state == .loading
          action(ReplyReader.label(state), ReplyReader.symbol(state), highlighted: active) {
            Haptics.play(.tap)
            listen()
          }.accessibilityAddTraits(active ? [.isSelected] : []).disabled(listenBlocked)
        }
      }
      if let target = message.reference {
        action("Reply", "arrowshape.turn.up.left", run: reply).disabled(!writable || replyLocked)
        if let store, allowsReaction {
          action("React", "face.smiling") {
            Haptics.play(.soft)
            choosing = true
          }
            .disabled(!writable || store.busy || store.pending != nil || (store.messages[target] == nil && !store.readFailed))
            .popover(isPresented: $choosing) {
              ReactionPicker(message: message, store: store, writable: writable, more: {
                expandEmoji = true
                choosing = false
              }) { choosing = false }
                .onDisappear {
                  presentationChanged(false)
                  if expandEmoji { expandEmoji = false; fullEmoji = true }
                }
            }
          ForEach(store.messages[target]?.reactions ?? [], id: \.emoji) { reaction in
            Button {
              Task { await store.react(reaction.mine ? nil : reaction.emoji, to: target) }
            } label: {
              HStack(spacing: 3) {
                Text(reaction.emoji).font(.footnote)
                if reaction.count > 1 {
                  Text(String(reaction.count))
                    .font(Typography.caption)
                    .foregroundStyle(Palette.muted)
                    .contentTransition(reduceMotion ? .opacity : .numericText())
                }
              }
              .padding(.horizontal, 8).frame(minWidth: reactionPillMinWidth, minHeight: 28)
              .background(reaction.mine ? Palette.accent : Palette.card, in: Capsule())
              .overlay(Capsule().strokeBorder(reaction.mine ? Palette.muted.opacity(0.45) : Palette.border, lineWidth: 1))
              .frame(minHeight: actionHeight).contentShape(Rectangle())
            }
            .buttonStyle(TactilePressStyle(scale: 0.94, pressedOpacity: 0.85))
            .disabled(!writable || store.busy || store.pending != nil)
            .accessibilityLabel("\(reaction.emoji), \(reaction.count) \(reaction.count == 1 ? "reaction" : "reactions")")
            .accessibilityAddTraits(reaction.mine ? [.isSelected] : [])
            .accessibilityHint(reaction.mine ? "Remove your reaction" : "Add this reaction")
            .transition(reduceMotion ? .opacity : .offset(x: -6).combined(with: .opacity))
          }
          .animation(TactileMotion.change(reduced: reduceMotion), value: store.messages[target]?.reactions)
        }
      }
      ForEach(extra.filter(\.inRow)) { item in
        action(item.label, item.symbol) {
          Haptics.play(.tap)
          item.run()
        }
          .disabled(!item.enabled)
          .accessibilityIdentifier("message.\(item.action.rawValue)")
      }
      if message.speaker == .bot && showsDetails {
        Menu {
          Button(Copy.howDone, systemImage: "list.bullet.rectangle", action: details)
          if let saw { Button(GroupWords.saw, systemImage: "eye", action: saw) }
          MessageActionButtons(items: extra.filter { !$0.inRow })
        } label: {
          Image(systemName: "ellipsis")
            .frame(width: hoverPlateSize, height: hoverPlateSize)
            .tactileHover(in: Circle(), opacity: 0.85)
            .frame(width: actionWidth, height: actionHeight)
            .contentShape(Rectangle().inset(by: -hitSlop))
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden)
        .frame(width: actionWidth, height: actionHeight).accessibilityLabel("More actions")
      }
    }
    }
    .scrollIndicators(.hidden)
    .defaultScrollAnchor(alignsTrailing ? .trailing : .leading, for: .alignment)
    #if os(iOS)
    .background(DisableEnclosingScrollsToTop())
    #endif
    .font(.system(size: 14, weight: .regular))
    .foregroundStyle(Palette.muted.opacity(0.76))
    .frame(height: actionHeight)
    .frame(maxWidth: .infinity, alignment: alignsTrailing ? .trailing : .leading)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Actions on this message")
    .onChange(of: choosing) { _, shown in presentationChanged(shown) }
    .sheet(isPresented: $fullEmoji) {
      if let target = message.reference, let store {
        EmojiReactionPicker(target: target, store: store, writable: writable) { fullEmoji = false }
          #if os(iOS)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
          .presentationDetents([.height(170)])
          .presentationDragIndicator(.visible)
          .presentationBackground(Palette.background)
          #endif
      }
    }
    .onChange(of: fullEmoji) { _, shown in presentationChanged(shown) }
    .onDisappear { presentationChanged(false) }
  }

  private var actionWidth: CGFloat { 32 }

  private var hitSlop: CGFloat {
    #if os(macOS)
    0
    #else
    6
    #endif
  }

  private var actionHeight: CGFloat {
    #if os(macOS)
    32
    #else
    44
    #endif
  }

  private var hoverPlateSize: CGFloat {
    #if os(macOS)
    28
    #else
    30
    #endif
  }

  private var reactionPillMinWidth: CGFloat { 36 }

  private func action(_ label: String, _ symbol: String, highlighted: Bool = false, run: @escaping () -> Void) -> some View {
    Button(action: run) {
      Image(systemName: symbol)
        .font(.system(size: 14, weight: highlighted ? .semibold : .regular))
        .foregroundStyle(highlighted ? Palette.foreground : Palette.muted.opacity(0.76))
        .contentTransition(reduceMotion ? .opacity : .symbolEffect(.replace))
        .frame(width: actionWidth, height: actionHeight)
        .contentShape(Rectangle().inset(by: -hitSlop))
    }
    .buttonStyle(TactileIconStyle(scale: 0.88, hoverSize: hoverPlateSize, hoverOpacity: 0.85))
    .help(label).accessibilityLabel(label)
  }
}

extension MessageInteractionStore {
  func react(_ emoji: String?, to target: MessageReference, onApplied: () -> Void = {}) async {
    await choose(emoji, for: target) {
      Haptics.play(.reaction)
      onApplied()
    }
  }
}

private struct ReactionPicker: View {
  let message: TranscriptMessage
  let store: MessageInteractionStore
  let writable: Bool
  let more: () -> Void
  let close: () -> Void
  var body: some View {
    shortcuts.presentationCompactAdaptation(.popover)
  }

  private var shortcuts: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let target = message.reference, store.messages[target] == nil {
        HStack(spacing: 10) {
          Text(store.loading ? "Loading reactions…" : "Could not load reactions.")
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
          if !store.loading {
            Button("Try again") {
              Haptics.play(.tap)
              Task { await store.reload() }
            }
            .font(Typography.caption.weight(.medium))
            .buttonStyle(.plain)
            .foregroundStyle(Palette.primary)
          }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 4)
      } else {
        HStack(spacing: 0) {
          ForEach(messageReactionChoices, id: \.0) { emoji, label in
            let mine = message.reference.flatMap { store.messages[$0]?.reactions.first(where: \.mine)?.emoji }
            Button {
              guard let target = message.reference else { return }
              Task { await store.react(mine == emoji ? nil : emoji, to: target, onApplied: close) }
            } label: {
              Text(emoji).font(.system(size: 26)).frame(width: 44, height: 44)
                .background(mine == emoji ? Palette.accent : .clear, in: Circle())
            }
            .buttonStyle(TactileIconStyle(scale: 0.88, hoverSize: 38, hoverOpacity: 0.72))
            .disabled(!writable || store.busy || store.pending != nil)
            .accessibilityLabel(label).accessibilityAddTraits(mine == emoji ? [.isSelected] : [])
          }
          Button {
            Haptics.play(.tap)
            more()
          } label: {
            Image(systemName: "plus").font(.system(size: 18, weight: .medium))
              .foregroundStyle(Palette.muted).frame(width: 44, height: 44)
          }
          .buttonStyle(TactileIconStyle(scale: 0.88, hoverSize: 36, hoverOpacity: 0.78))
          .accessibilityLabel("More emoji").help("More emoji")
          .accessibilityIdentifier("reaction.more")
          .disabled(!writable || store.busy || store.pending != nil)
        }
        if let error = store.error { Text(error).font(Typography.caption).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true) }
      }
    }
    .padding(8)
  }
}

struct MessageReactionMenu: View {
  let target: MessageReference
  let store: MessageInteractionStore
  let more: () -> Void
  var body: some View {
    Menu("React", systemImage: "face.smiling") {
      if store.messages[target] == nil {
        Button("Reload reactions", systemImage: "arrow.clockwise") {
          Task { await store.reload() }
        }
      } else {
        ForEach(messageReactionChoices, id: \.0) { emoji, label in
          let mine = store.messages[target]?.reactions.first(where: \.mine)?.emoji
          Button("\(emoji) \(label)", systemImage: mine == emoji ? "checkmark" : "") {
            Task { await store.react(mine == emoji ? nil : emoji, to: target) }
          }
        }
        Button("More emoji…", systemImage: "plus", action: more)
      }
    }
    .disabled(store.busy || store.pending != nil || (store.messages[target] == nil && !store.readFailed))
  }
}

struct MessageQuotePreview: View {
  let quote: QuotedMessage
  let botName: String
  var draft = false
  var foreground: Color? = nil
  let action: () -> Void

  var body: some View {
    Group {
      if draft {
        HStack(alignment: .top, spacing: 0) {
          content
          Button(action: action) {
            Image(systemName: "xmark").font(.system(size: 12, weight: .medium))
              .foregroundStyle(Palette.muted).frame(width: 44, height: 44)
              .contentShape(Rectangle())
          }
          .buttonStyle(TactileIconStyle(scale: 0.88, hoverSize: 28))
          .accessibilityLabel("Cancel reply")
        }
      } else {
        Button {
          Haptics.play(.tap)
          action()
        } label: { content }
          .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 10))
          .accessibilityLabel("Open quoted message: \(quote.text)")
      }
    }
  }

  private var content: some View {
      HStack(alignment: .top, spacing: 10) {
        RoundedRectangle(cornerRadius: 1)
          .fill(foreground.map { $0.opacity(0.45) } ?? Palette.muted.opacity(0.5))
          .frame(width: 2)
        VStack(alignment: .leading, spacing: 4) {
          Text("\(draft ? "Replying to " : "")\(quote.authorName ?? (quote.role == "user" ? "You" : botName))")
            .font(ConversationAppearance.caption.weight(.medium))
            .foregroundStyle(foreground ?? Palette.foreground)
          Text(QuotedMarkdown.attributed(quote.text)).font(draft ? ConversationAppearance.preview : ConversationAppearance.caption)
            .foregroundStyle(foreground.map { $0.opacity(0.9) } ?? Palette.muted).lineLimit(2)
        }
        Spacer(minLength: 0)
      }
      .fixedSize(horizontal: false, vertical: true)
      .padding(.leading, 10).padding(.vertical, 6)
  }
}

enum QuotedMarkdown {
  static func attributed(_ raw: String) -> AttributedString {
    let lines = raw.components(separatedBy: .newlines).compactMap { line -> String? in
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      if trimmed.isEmpty || trimmed.hasPrefix("```") { return nil }
      return stripBlockPrefix(trimmed)
    }
    let normalized = lines.joined(separator: " ")
    guard !normalized.isEmpty else { return AttributedString(raw) }
    let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
    return (try? AttributedString(markdown: normalized, options: options)) ?? AttributedString(normalized)
  }

  private static func stripBlockPrefix(_ line: String) -> String {
    var value = line
    while value.hasPrefix("#") || value.hasPrefix(">") {
      if value.hasPrefix("#") {
        let stripped = value.drop(while: { $0 == "#" })
        guard stripped.first == " " else { break }
        value = String(stripped.dropFirst()).trimmingCharacters(in: .whitespaces)
      } else if value.hasPrefix(">") {
        value = String(value.dropFirst()).trimmingCharacters(in: .whitespaces)
      }
    }
    if value.hasPrefix("- ") || value.hasPrefix("* ") || value.hasPrefix("+ ") {
      value = String(value.dropFirst(2)).trimmingCharacters(in: .whitespaces)
    } else if let dot = value.firstIndex(of: "."), dot != value.startIndex,
              value[..<dot].allSatisfy(\.isNumber),
              value.index(after: dot) < value.endIndex,
              value[value.index(after: dot)] == " " {
      value = String(value[value.index(dot, offsetBy: 2)...]).trimmingCharacters(in: .whitespaces)
    }
    return value
  }
}

#if os(iOS)
private struct DisableEnclosingScrollsToTop: UIViewRepresentable {
  func makeUIView(context: Context) -> ProbeView {
    ProbeView()
  }

  func updateUIView(_ view: ProbeView, context: Context) {
    view.disableEnclosingScrollsToTop()
  }

  final class ProbeView: UIView {
    override func didMoveToWindow() {
      super.didMoveToWindow()
      disableEnclosingScrollsToTop()
    }

    func disableEnclosingScrollsToTop() {
      var current: UIView? = superview
      while let candidate = current {
        if let scrollView = candidate as? UIScrollView {
          scrollView.scrollsToTop = false
          return
        }
        current = candidate.superview
      }
    }
  }
}
#endif

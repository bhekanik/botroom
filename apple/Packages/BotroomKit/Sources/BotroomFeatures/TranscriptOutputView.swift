import BotroomCore
import BotroomDesign
import SwiftUI

struct TranscriptOutputView: View {
  let message: TranscriptMessage
  let output: TranscriptOutput
  var actions: MessageActionContext? = nil
  @Environment(\.outputOpener) private var opener
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.conversationFont) private var conversationFont

  private var opened: OpenedOutput? {
    guard let opener else { return nil }
    switch output.kind {
    case .file: return nil
    case .page: return output.page.map { .page(id: $0, title: output.title) }
    case .html: return .card(chatId: opener.chatId, callId: output.callId, title: output.title)
    }
  }

  private var library: BotLibraryStore? { actions.map { $0.room.botProfiles.library(forBot: $0.bot.id) } }
  private var published: BotPage? { output.page.flatMap { library?.page($0) } }
  private var gone: String? {
    guard output.kind == .page, let library else { return nil }
    if let published, published.status != .deleted { return published.status == .expired ? published.expiry().lowercased() : nil }
    return library.pages != nil && library.pagesSettled ? "deleted" : nil
  }
  private var title: String { published.flatMap { $0.title.isEmpty ? nil : $0.title } ?? output.title }
  private var kind: String {
    if output.kind == .page { return gone.map { "Page · \($0)" } ?? "Page" }
    return output.scriptless == true ? "Card · Scripts off" : "Card"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if output.kind == .file {
        if let actions, let id = output.artifactId, let library {
          TranscriptLibraryFile(id: id, store: library, outputs: actions.room.botProfiles.outputs)
        }
      } else if output.kind == .html, let actions {
        caption(actions)
        InlineCard(output: output, context: actions) { if let opened { opener?.open(opened) } }
        CardPageRow(output: output, context: actions)
      } else {
        tile
      }
    }
    .task(id: output.page) {
      guard let page = output.page, let library else { return }
      Task { await library.lookAgain(for: page) }
      await library.watchPages()
    }
  }

  private var tile: some View {
    HStack(spacing: 0) {
      Button {
        if let opened {
          Haptics.play(.tap)
          opener?.open(opened)
        }
      } label: {
        VStack(alignment: .leading, spacing: 12) {
          HStack(alignment: .top, spacing: 12) {
            Image(systemName: output.kind == .page ? "doc.text" : "rectangle.on.rectangle")
              .font(.system(size: 20)).foregroundStyle(Palette.muted).accessibilityHidden(true)
              .frame(width: 44, height: 44)
              .background(Palette.accent.opacity(0.5), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
              Text(title).font(conversationFont.weight(.medium)).multilineTextAlignment(.leading)
              Text(kind).font(ConversationAppearance.caption).foregroundStyle(Palette.muted)
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            if !typeSize.isAccessibilitySize, gone == nil { openLabel }
          }
          if typeSize.isAccessibilitySize, gone == nil { HStack { Spacer(); openLabel } }
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 12, hoverOpacity: 0.45))
      .disabled(opened == nil || gone != nil)
      .accessibilityLabel(gone == nil ? "Open \(title), \(output.kind == .page ? "page" : "card")" : "\(title), \(kind)")
      .accessibilityIdentifier("conversation.output.\(output.callId)")
      if output.kind == .html, let actions { CardMenu(message: message, output: output, context: actions) }
    }
    .padding(.leading, 14).padding(.vertical, 14)
    .padding(.trailing, output.kind == .html && actions != nil ? 4 : 14)
    .frame(minHeight: 56)
    .foregroundStyle(gone == nil ? Palette.foreground : Palette.muted)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 18))
    .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Palette.border.opacity(0.5), lineWidth: 0.5))
  }

  private func caption(_ actions: MessageActionContext) -> some View {
    HStack(spacing: 4) {
      Text(title).font(ConversationAppearance.caption.weight(.medium)).foregroundStyle(Palette.muted).lineLimit(1).truncationMode(.tail)
        .frame(maxWidth: .infinity, alignment: .leading)
      if output.scriptless == true {
        Text("Scripts off").font(ConversationAppearance.caption).foregroundStyle(Palette.muted).fixedSize()
          .help("This reply read outside content, so the card’s scripts don’t run.")
      }
      Button {
        if let opened {
          Haptics.play(.tap)
          opener?.open(opened)
        }
      } label: {
        Image(systemName: "arrow.up.left.and.arrow.down.right").foregroundStyle(Palette.muted).frame(width: 44, height: 44).contentShape(Rectangle())
      }
      .buttonStyle(TactileIconStyle(scale: 0.88, hoverSize: 30))
      .disabled(opened == nil)
      .help("Open full screen")
      .accessibilityLabel("Open \(title) full screen")
      .accessibilityIdentifier("conversation.output.\(output.callId)")
      CardMenu(message: message, output: output, context: actions)
    }
    .frame(minHeight: 32)
  }

  private var openLabel: some View {
    Text("Open").font(Typography.caption).foregroundStyle(Palette.primary).fixedSize().accessibilityHidden(true)
  }
}

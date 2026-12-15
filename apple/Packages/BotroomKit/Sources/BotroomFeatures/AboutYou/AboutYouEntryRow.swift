import BotroomCore
import BotroomDesign
import SwiftUI

struct AboutYouEntryRow: View {
  let entry: AboutYouEntry
  let value: AboutYouSnapshot
  let settings: AboutYouStore
  let address: BotroomAddress
  @Binding var forgetting: String?
  let edit: () -> Void
  @State private var why = false
  @Environment(\.dynamicTypeSize) private var size
  @AccessibilityFocusState private var warningFocused: Bool

  #if os(macOS)
  private static let control: CGFloat = 28
  #else
  private static let control: CGFloat = 44
  #endif

  private var layout: AnyLayout {
    size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(alignment: .top, spacing: 4))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      layout {
        VStack(alignment: .leading, spacing: 2) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            if pinned { Image(systemName: "pin.fill").imageScale(.small).foregroundStyle(Palette.muted).accessibilityLabel("Pinned") }
            Text(entry.text).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
          }
          .accessibilityElement(children: .combine)
          source
          Text("Seen by all your bots\(settings.enabled ? "" : " (off)")").foregroundStyle(Palette.muted)
            .font(.footnote)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        HStack(spacing: 4) {
          Button {
            why.toggle()
            forgetting = nil
          } label: {
            Image(systemName: "questionmark.circle").frame(minWidth: Self.control, minHeight: Self.control).contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .foregroundStyle(Palette.muted)
          .help("Why does it think that?")
          .accessibilityLabel("Why does it think that? \(entry.text)")
          .accessibilityValue(why ? "Shown" : "Hidden")
          .accessibilityIdentifier("settings.aboutYou.why.\(entry.id)")
          menu
        }
      }
      if why, forgetting != entry.id {
        VStack(alignment: .leading, spacing: 4) {
          ForEach(AboutYouWords.why(entry, bot: value.botName(entry)), id: \.self) { line in
            Text(line).fixedSize(horizontal: false, vertical: true)
          }
        }
        .font(.footnote).foregroundStyle(Palette.muted)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("settings.aboutYou.reason")
      }
      if forgetting == entry.id { warning }
      if let error = settings.error(for: .entry(entry.id)) { AboutYouProblem(message: error, settings: settings).font(.footnote) }
    }
    .padding(.vertical, 2)
  }

  private var pinned: Bool {
    if case .pin(let changed, let pinned) = settings.pending, changed.id == entry.id { return pinned }
    return entry.pinned
  }

  @ViewBuilder private var source: some View {
    let words = AboutYouWords.source(entry, bot: value.botName(entry))
    if let chat = value.chat(entry), let url = URL(string: MessageLink.url(address, botId: chat.botId, chatId: chat.chatId, receivedId: nil)) {
      Link(destination: url) { HStack(spacing: 3) { Text(words).underline(); OpensWeb() } }
        .font(.footnote).foregroundStyle(Palette.muted)
        .accessibilityHint("Opens Botroom on the web")
    } else {
      Text(words).font(.footnote).foregroundStyle(Palette.muted)
    }
  }

  private var menu: some View {
    Menu {
      Button(entry.pinned ? "Unpin" : "Pin", systemImage: entry.pinned ? "pin.slash" : "pin") {
        Task { await settings.set(.pin(entry, !entry.pinned)) }
      }
      Button("Edit", systemImage: "pencil", action: edit)
      Button("Forget…", systemImage: "trash", role: .destructive) {
        why = false
        forgetting = entry.id
        warningFocused = true
      }
    } label: {
      Image(systemName: "ellipsis").frame(minWidth: Self.control, minHeight: Self.control).contentShape(Rectangle())
    }
    .menuStyle(.button)
    .buttonStyle(.plain)
    .menuIndicator(.hidden)
    .fixedSize()
    .foregroundStyle(Palette.muted)
    .disabled(!settings.canChange)
    .accessibilityLabel("More for \(entry.text)")
    .accessibilityIdentifier("settings.aboutYou.more.\(entry.id)")
  }

  private var warning: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(AboutYouWords.forgetWarning(entry)).font(.footnote).fixedSize(horizontal: false, vertical: true)
        .accessibilityFocused($warningFocused)
        .accessibilityIdentifier("settings.aboutYou.warning")
      HStack {
        Spacer()
        Button("Keep it") { forgetting = nil }
          .buttonStyle(.bordered)
          .keyboardShortcut(.cancelAction)
          .accessibilityIdentifier("settings.aboutYou.keep")
        Button(forgettingNow ? "Forgetting…" : "Forget", role: .destructive) {
          Task { if await settings.set(.forget(entry)) { forgetting = nil } }
        }
        .buttonStyle(.bordered)
        .tint(Palette.destructive)
        .disabled(!settings.canChange)
        .accessibilityIdentifier("settings.aboutYou.forget")
      }
    }
    .padding(12)
    .background(Palette.accent.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
  }

  private var forgettingNow: Bool { settings.pending == .forget(entry) }
}

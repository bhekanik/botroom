import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct CardSourceSelection: Identifiable, Equatable {
  let id: String
  let source: CardSource
}

struct CardMenu: View {
  let message: TranscriptMessage
  let output: TranscriptOutput
  let context: MessageActionContext
  @Environment(\.scenePhase) private var phase
  @State private var request: UUID?

  private var library: BotLibraryStore { context.room.botProfiles.library(forBot: context.bot.id) }

  var body: some View {
    Menu {
      Button("View source", systemImage: "chevron.left.forwardslash.chevron.right") { read { context.desk.viewing = CardSourceSelection(id: output.callId, source: $0) } }
      Button("Copy HTML", systemImage: "doc.on.doc") { read { context.copyHTML($0.html) } }
      if context.availability.canWrite {
        Button("Save to Library", systemImage: "doc.badge.plus") { context.saveToLibrary(message) }
          .disabled(!context.availability.enablesCard())
        if library.page(fromCall: output.callId) == nil {
          Button("Make a page", systemImage: "macwindow") { context.makePage(output) }
            .disabled(library.makingPage != nil || !context.availability.enablesCard())
        }
      }
    } label: {
      Group {
        if request != nil { Text("…").font(Typography.meta).foregroundStyle(Palette.muted) } else { Image(systemName: "ellipsis").foregroundStyle(Palette.muted) }
      }
      .frame(width: 44, height: 44).contentShape(Rectangle())
    }
    .menuOrder(.fixed)
    .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
    .disabled(request != nil)
    .onDisappear { request = nil }
    .onChange(of: phase) { _, phase in
      if phase == .background { request = nil }
    }
    .help("Card actions")
    .accessibilityLabel("Card actions")
    .accessibilityIdentifier("card.actions.\(output.callId)")
  }

  private func read(_ then: @escaping (CardSource) -> Void) {
    let id = UUID()
    request = id
    Task {
      await context.readCard(message, output) { source in
        if request == id { then(source) }
      }
      if request == id { request = nil }
    }
  }
}

struct CardPageRow: View {
  let output: TranscriptOutput
  let context: MessageActionContext
  @Environment(\.outputOpener) private var opener

  private var library: BotLibraryStore { context.room.botProfiles.library(forBot: context.bot.id) }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if library.makingPage == output.callId {
        PageRow(title: output.title, line: "Page · making it…", open: nil)
      } else if let page = library.page(fromCall: output.callId) {
        PageRow(title: page.title, line: page.status == .expired ? "Page · \(page.expiry().lowercased())" : "Page",
                open: page.status == .live && page.url != nil ? { opener?.open(.page(id: page.id, title: page.title)) } : nil)
          .accessibilityIdentifier("card.page.\(output.callId)")
      }
      if let problem = library.cardProblems[output.callId] {
        Text(problem).font(ConversationAppearance.caption).foregroundStyle(Palette.destructive).accessibilityIdentifier("card.page.problem")
      }
    }
    .task { await library.watchPages() }
  }
}

struct PageRow: View {
  let title: String
  let line: String
  let open: (() -> Void)?

  var body: some View {
    Button { open?() } label: {
      HStack(spacing: 10) {
        Image(systemName: "doc.text").font(.system(size: 14)).foregroundStyle(Palette.muted).accessibilityHidden(true)
        Text(title).font(ConversationAppearance.preview.weight(.medium)).foregroundStyle(open == nil ? Palette.muted : Palette.foreground).lineLimit(2).multilineTextAlignment(.leading)
        Text(line).font(ConversationAppearance.caption).foregroundStyle(Palette.muted)
        Spacer(minLength: 4)
        if open != nil { Text("Open").font(ConversationAppearance.caption).foregroundStyle(Palette.primary).fixedSize().accessibilityHidden(true) }
      }
      .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 44)
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, lineWidth: 0.5))
      .contentShape(RoundedRectangle(cornerRadius: 12))
    }
    .buttonStyle(.plain)
    .disabled(open == nil)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(open == nil ? "\(title), \(line)" : "Open \(title), page")
    .accessibilityAddTraits(.isButton)
  }
}

struct CardSourceSheet: View {
  let source: CardSource
  @State private var copies = MessageCopyFeedback()
  @ReducedMotion private var reduced
  @Environment(\.dismiss) private var dismiss

  private var lines: [Substring] { source.html.split(separator: "\n", omittingEmptySubsequences: false) }

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 2) {
          ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
            Text(line.isEmpty ? " " : String(line)).font(Typography.mono).foregroundStyle(Palette.foreground).textSelection(.enabled)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
        .padding(16)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("The card’s HTML as plain text.")
        .accessibilityIdentifier("card.source")
      }
      .background(Palette.background)
      .navigationTitle("Source · \(source.title)")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("card.source.close") }
        ToolbarItem(placement: .primaryAction) {
          Button { copies.copyHTML(source.html) } label: {
            Text("Copy HTML").hidden().overlay {
              Text(copies.receipt.map { $0.copied ? "Copied" : "Try again" } ?? "Copy HTML")
                .contentTransition(.opacity)
                .animation(TactileMotion.change(reduced: reduced), value: copies.receipt)
            }
          }
          .accessibilityLabel(copies.receipt?.outcome.notice ?? "Copy HTML")
          .accessibilityIdentifier("card.source.copy")
        }
      }
    }
    #if os(macOS)
    .frame(minWidth: 560, idealWidth: 760, minHeight: 420, idealHeight: 600)
    #else
    .presentationDetents([.large])
    #endif
  }
}

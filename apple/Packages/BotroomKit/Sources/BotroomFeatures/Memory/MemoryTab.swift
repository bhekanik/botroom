import BotroomCore
import BotroomDesign
import SwiftUI

struct MemoryTab: View {
  let botId: String
  let name: String
  let room: RoomStore
  let store: BotMemoryStore
  @Binding var sheet: MemorySheet?
  @Binding var export: OpenedFile?
  let close: () -> Void
  @State private var words = ""

  var body: some View {
    Group {
      if let value = store.value, let chat = value.chatId {
        tools(chat)
        if let problem { Section { ProfileProblemText(problem) } }
        if !store.fresh, store.readError != nil { retry }
        if store.query.isEmpty { ReadingNowSection(name: name, value: value) }
        notes(value, chat)
        DreamSection(botId: botId, room: room, store: room.botProfiles.dream(forBot: botId), close: close).id(botId)
      } else if store.value != nil {
        Section { Text("Talk to \(name) first to see what it remembers.").font(Typography.meta).foregroundStyle(Palette.muted).accessibilityIdentifier("memory.empty") }
        DreamSection(botId: botId, room: room, store: room.botProfiles.dream(forBot: botId), close: close).id(botId)
      } else if let problem = store.readError {
        Section { ProfileProblemText(problem) }
        retry
      } else {
        Section { Text("Reading \(name)’s notes…").font(Typography.meta).foregroundStyle(Palette.muted) }
      }
    }
  }

  private var problem: String? {
    if let problem = store.problem { return problem }
    if case .failed(let message) = store.found { return message }
    return nil
  }

  private var retry: some View {
    Section {
      Button("Check again") { Task { await store.refresh() } }.foregroundStyle(Palette.primary).disabled(store.busy).accessibilityIdentifier("memory.retry")
    }
  }

  private func tools(_ chat: String) -> some View {
    Section {
      HStack(spacing: 8) {
        Image(systemName: "magnifyingglass").font(.system(size: 14)).foregroundStyle(Palette.muted).accessibilityHidden(true)
        TextField("Search notes", text: $words, prompt: Text("Search notes, tags or links").foregroundStyle(Palette.muted))
          .labelsHidden().textFieldStyle(.plain).font(Typography.body).lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
          .autocorrectionDisabled()
          #if os(iOS)
          .textInputAutocapitalization(.never)
          .submitLabel(.search)
          #else
          .onExitCommand { words = "" }
          #endif
          .accessibilityLabel("Search notes")
          .accessibilityIdentifier("memory.search")
        if !words.isEmpty {
          Button { words = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.muted).frame(minWidth: 28, minHeight: 28).contentShape(Rectangle()) }
            .buttonStyle(.plain).accessibilityLabel("Clear search").accessibilityIdentifier("memory.clearSearch")
        }
        Button {
          Haptics.play(.tap)
          sheet = .note(nil, chat)
        } label: {
          Label("New", systemImage: "plus")
            .font(Typography.meta.weight(.medium))
            .foregroundStyle(Palette.foreground)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(Palette.accent, in: Capsule())
        }
        .buttonStyle(.plain)
        .disabled(store.work != nil)
        .accessibilityLabel("New note")
        .accessibilityIdentifier("memory.newNote")
        Menu {
          Button("New note") { sheet = .note(nil, chat) }
          Divider()
          Button("Export notes") {
            Task { if let data = await store.export(from: chat) { export = OpenedFile(name: "botroom-knowledge.json", data: data) } }
          }
          Button("Rebuild index") { Task { await store.rebuild(openedIn: chat) } }
          Button("Restore…") { sheet = .restore(chat) }
        } label: {
          Image(systemName: "ellipsis").foregroundStyle(Palette.foreground).frame(minWidth: 32, minHeight: 32).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
        .fixedSize()
        .disabled(store.work != nil)
        .accessibilityLabel("Memory actions")
        .accessibilityIdentifier("memory.actions")
      }
      .task(id: words) {
        if !words.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
        if !Task.isCancelled { await store.search(words) }
      }
      .onChange(of: store.changes) { words = "" }
    }
  }

  @ViewBuilder private func notes(_ value: MemorySnapshot, _ chat: String) -> some View {
    let searching = store.query
    Section(searching.isEmpty ? "Knowledge (\(value.notes.count))" : "Notes matching “\(searching)”") {
      switch store.found {
      case .searching: Text("Searching…").font(Typography.meta).foregroundStyle(Palette.muted)
      case .failed: EmptyView()
      case .notes(let found): rows(found, chat, empty: "No matching notes.")
      case .none: rows(value.notes, chat, empty: "\(name) hasn’t saved any notes yet.")
      }
    }
  }

  @ViewBuilder private func rows(_ notes: [MemoryNote], _ chat: String, empty: String) -> some View {
    if notes.isEmpty {
      Text("\(empty) Sensitive older material stays private and isn’t searchable.").font(Typography.meta).foregroundStyle(Palette.muted)
        .fixedSize(horizontal: false, vertical: true)
    }
    ForEach(notes) { note in
      NoteRow(note: note, busy: store.work != nil, edit: { sheet = .note(note, chat) }, share: { Task { await store.share(note, openedIn: chat) } },
              supersede: { sheet = .supersede(note, chat) }, forget: { sheet = .forget(note, chat) })
    }
  }
}

enum MemorySheet: Identifiable {
  case note(MemoryNote?, String)
  case supersede(MemoryNote, String)
  case forget(MemoryNote, String)
  case restore(String)

  var id: String {
    switch self {
    case .note(let note, _): "note-\(note?.id ?? "new")"
    case .supersede(let note, _): "supersede-\(note.id)"
    case .forget(let note, _): "forget-\(note.id)"
    case .restore: "restore"
    }
  }
}

struct MemorySheetView: View {
  let sheet: MemorySheet
  let name: String
  let store: BotMemoryStore

  var body: some View {
    switch sheet {
    case .note(let note, let chat): NoteSheet(name: name, store: store, note: note, chat: chat)
    case .supersede(let note, let chat): SupersedeSheet(store: store, note: note, chat: chat)
    case .restore(let chat): RestoreSheet(store: store, chat: chat)
    case .forget(let note, let chat):
      ConfirmSheet(title: "Forget this note?", message: "“\(note.title)” won’t be used in \(name)’s future answers. Past chat transcripts stay as they are.",
                   confirm: "Forget") { await store.forget(note, openedIn: chat) }
    }
  }
}

struct NoteRow: View {
  let note: MemoryNote
  let busy: Bool
  let edit: () -> Void
  let share: () -> Void
  let supersede: () -> Void
  let forget: () -> Void
  @State var open = false
  @State private var showsSources = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { open.toggle() } label: {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Palette.muted)
            .rotationEffect(.degrees(open ? 90 : 0)).frame(width: 11).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 8) {
              Text(note.title.isEmpty ? "Untitled note" : note.title).font(Typography.body).foregroundStyle(Palette.foreground).lineLimit(open ? nil : 2)
              if let shared = note.shared {
                Text(shared).font(Typography.caption).foregroundStyle(Palette.muted)
                  .padding(.horizontal, 7).padding(.vertical, 1).background(Palette.accent, in: Capsule())
              }
            }
            if !note.line.isEmpty { Text(note.line).font(Typography.meta).foregroundStyle(Palette.muted).lineLimit(open ? nil : 2) }
          }
          .multilineTextAlignment(.leading)
          Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityValue(open ? "Expanded" : "Collapsed")
      .accessibilityIdentifier("memory.note.\(note.id)")
      if open { detail }
    }
  }

  private var detail: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(note.body).font(Typography.meta).foregroundStyle(Palette.foreground).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
      DisclosedText(summary: "Provenance and links", text: note.provenance, open: $showsSources)
      if note.editable {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 18) { editing; retiring }
          VStack(alignment: .leading, spacing: 0) { HStack(spacing: 18) { editing }; HStack(spacing: 18) { retiring } }
          VStack(alignment: .leading, spacing: 0) { editing; retiring }
        }
      } else {
        Text("A reviewed shared note. Only the bot that wrote it can change it.").font(Typography.caption).foregroundStyle(Palette.muted)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .padding(.top, 10).padding(.leading, 21)
  }

  @ViewBuilder private var editing: some View {
    action("Edit", edit)
    action("Share review", share)
  }

  @ViewBuilder private var retiring: some View {
    action("Supersede", supersede)
    action("Forget", forget, Palette.destructive)
  }

  private func action(_ words: String, _ run: @escaping () -> Void, _ color: Color = Palette.primary) -> some View {
    Button(action: run) {
      Text(words).font(Typography.meta).foregroundStyle(color).lineLimit(1).fixedSize()
        .frame(minHeight: target).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(busy)
    .opacity(busy ? 0.5 : 1)
  }

  private var target: CGFloat {
    #if os(iOS)
    44
    #else
    26
    #endif
  }
}

struct DisclosedText: View {
  let summary: String
  let text: String
  @Binding var open: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Button { open.toggle() } label: {
        HStack(spacing: 6) {
          Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).rotationEffect(.degrees(open ? 90 : 0)).accessibilityHidden(true)
          Text(summary).font(Typography.meta).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(Palette.muted)
        .frame(minHeight: 28)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityValue(open ? "Expanded" : "Collapsed")
      if open {
        Text(text).font(Typography.mono).foregroundStyle(Palette.muted).textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(10)
          .background(Palette.accent.opacity(0.5), in: RoundedRectangle(cornerRadius: 10))
      }
    }
  }
}

import BotroomCore
import BotroomDesign
import SwiftUI
import UniformTypeIdentifiers

struct NoteSheet: View {
  let name: String
  let store: BotMemoryStore
  let note: MemoryNote?
  let chat: String
  @State private var draft: MemoryDraft
  @State private var saving = false
  @State private var problem: String?
  @State private var confirmDiscard = false
  @Environment(\.dismiss) private var dismiss

  init(name: String, store: BotMemoryStore, note: MemoryNote?, chat: String) {
    self.name = name
    self.store = store
    self.note = note
    self.chat = chat
    _draft = State(initialValue: MemoryDraft(note))
  }

  private var changed: Bool { draft != MemoryDraft(note) }
  private var types: [String] { MemoryDraft.types + (MemoryDraft.types.contains(draft.type) ? [] : [draft.type]) }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Text("A private note for \(name). Saving a correction makes a shared note private again; sharing needs a new review.")
            .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          NoteField(label: "Title") {
            TextField("Title", text: $draft.title, axis: .vertical).noteField().accessibilityIdentifier("note.title")
          }
          NoteField(label: "Type") {
            Picker("Type", selection: $draft.type) {
              ForEach(types, id: \.self) { Text(MemoryNote.kindLabel($0)).tag($0) }
            }
            .pickerStyle(.menu).labelsHidden().tint(Palette.foreground)
            .accessibilityIdentifier("note.type")
          }
          NoteField(label: "Note") {
            MessageTextEditor(text: $draft.body, label: "Note", identifier: "note.body", font: Typography.body).frame(height: 180)
          }
          NoteField(label: "Tags", hint: "Comma separated; use / for hierarchy.") {
            TextField("Tags", text: $draft.tags).noteField()
              .autocorrectionDisabled()
              #if os(iOS)
              .textInputAutocapitalization(.never)
              #endif
              .accessibilityIdentifier("note.tags")
          }
          if let problem { ProfileProblemText(problem) }
        }
        .disabled(saving)
        .padding(16)
      }
      .background(Palette.background)
      .navigationTitle(note == nil ? "New note" : "Edit note")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(Copy.cancel) { if changed { confirmDiscard = true } else { dismiss() } }.disabled(saving)
            .confirmationDialog("Discard your changes?", isPresented: $confirmDiscard, titleVisibility: .visible) {
              Button("Discard changes", role: .destructive) { dismiss() }
              Button("Keep editing", role: .cancel) {}
            }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "Saving…" : "Save note", action: save).disabled(saving || !draft.complete)
            .keyboardShortcut(.return, modifiers: .command)
            .accessibilityIdentifier("note.save")
        }
      }
    }
    .interactiveDismissDisabled(saving || changed)
    #if os(macOS)
    .frame(width: 460, height: 560)
    #endif
    .onChange(of: draft) { _, next in
      var fitted = next
      fitted.title = ReplyText.prefix(next.title.replacingOccurrences(of: "\n", with: " "), MemoryDraft.titleLimit)
      fitted.body = ReplyText.prefix(next.body, MemoryDraft.bodyLimit)
      fitted.tags = ReplyText.prefix(next.tags, MemoryDraft.tagsLimit)
      if fitted != next { draft = fitted }
    }
  }

  private func save() {
    saving = true
    problem = nil
    Task {
      let outcome = await store.save(draft, editing: note, openedIn: chat)
      saving = false
      switch outcome {
      case .done: dismiss()
      case .refused(let message): problem = message
      case .dropped: break
      }
    }
  }
}

struct SupersedeSheet: View {
  let store: BotMemoryStore
  let note: MemoryNote
  let chat: String
  @State private var replacement = ""
  @State private var saving = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  private var candidates: [MemoryNote] { (store.value?.notes ?? []).filter { $0.id != note.id } }
  private var next: String { replacement.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Text("Save the replacement first. “\(note.title)” won’t be used in future answers; past transcripts stay.")
            .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          if !candidates.isEmpty {
            NoteField(label: "Replacement note") {
              Picker("Replacement note", selection: Binding(get: { candidates.contains { $0.id == next } ? next : "" }, set: { replacement = $0 })) {
                Text("Choose").tag("")
                ForEach(candidates) { Text($0.title.isEmpty ? $0.id : $0.title).tag($0.id) }
              }
              .pickerStyle(.menu).labelsHidden().tint(Palette.foreground)
              .accessibilityIdentifier("supersede.pick")
            }
          }
          NoteField(label: "Replacement note ID", hint: "Or paste the ID of a note not listed.") {
            TextField("Replacement note ID", text: $replacement).noteField(Typography.mono)
              .autocorrectionDisabled()
              #if os(iOS)
              .textInputAutocapitalization(.never)
              #endif
              .accessibilityIdentifier("supersede.id")
          }
          if let problem { ProfileProblemText(problem) }
        }
        .disabled(saving)
        .padding(16)
      }
      .background(Palette.background)
      .navigationTitle("Supersede note")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "Superseding…" : "Supersede", action: save).disabled(saving || next.isEmpty).accessibilityIdentifier("supersede.save")
        }
      }
    }
    .interactiveDismissDisabled(saving)
    #if os(macOS)
    .frame(width: 460, height: 360)
    #endif
    .onChange(of: replacement) { _, now in if now.utf16.count > 36 { replacement = ReplyText.prefix(now.trimmingCharacters(in: .whitespacesAndNewlines), 36) } }
  }

  private func save() {
    saving = true
    problem = nil
    Task {
      let outcome = await store.forget(note, replacement: next, openedIn: chat)
      saving = false
      switch outcome {
      case .done: dismiss()
      case .refused(let message): problem = message
      case .dropped: break
      }
    }
  }
}

struct RestoreSheet: View {
  let store: BotMemoryStore
  let chat: String
  @State private var raw = ""
  @State private var saving = false
  @State private var choosing = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Text("Paste an export from this same bot. Existing notes are never overwritten.")
            .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          NoteField(label: "Export JSON") {
            MessageTextEditor(text: $raw, label: "Export JSON", identifier: "restore.json", font: Typography.mono).frame(height: 220)
          }
          Button("Or choose a file") { choosing = true }
            .buttonStyle(.plain).font(Typography.meta).foregroundStyle(Palette.primary).frame(minHeight: 32)
            .accessibilityIdentifier("restore.choose")
          if let problem { ProfileProblemText(problem) }
        }
        .disabled(saving)
        .padding(16)
      }
      .background(Palette.background)
      .navigationTitle("Restore notes")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "Restoring…" : "Restore", action: save)
            .disabled(saving || raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityIdentifier("restore.save")
        }
      }
    }
    .interactiveDismissDisabled(saving)
    #if os(macOS)
    .frame(width: 460, height: 480)
    #endif
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.json]) { result in
      guard case .success(let url) = result else { return }
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      if let text = try? String(contentsOf: url, encoding: .utf8) { raw = text } else { problem = "Couldn’t read that file." }
    }
  }

  private func save() {
    saving = true
    problem = nil
    Task {
      let outcome = await store.restore(raw, openedIn: chat)
      saving = false
      switch outcome {
      case .done: dismiss()
      case .refused(let message): problem = message
      case .dropped: break
      }
    }
  }
}

private struct NoteField<Content: View>: View {
  let label: String
  var hint: String?
  @ViewBuilder var content: () -> Content

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(label).font(Typography.meta.weight(.medium)).accessibilityHidden(true)
      content()
      if let hint { Text(hint).font(Typography.caption).foregroundStyle(Palette.muted) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

private extension View {
  func noteField(_ font: Font = Typography.body) -> some View {
    textFieldStyle(.plain).font(font).foregroundStyle(Palette.foreground)
      .padding(12)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, lineWidth: 1))
  }
}

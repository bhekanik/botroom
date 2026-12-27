import BotroomContract
import BotroomCore
import BotroomDesign
import SwiftUI

public struct PeopleView: View {
  let room: RoomStore
  @State private var people: [Components.Schemas.PersonCard] = []
  @State private var query = ""
  @State private var loading = true
  @State private var busy = false
  @State private var errorMessage: String?
  @State private var editing: Components.Schemas.PersonCard?
  @State private var showingAdd = false
  @State private var forgetting: Components.Schemas.PersonCard?
  @State private var mergingSource: Components.Schemas.PersonCard?

  public init(room: RoomStore) {
    self.room = room
    _people = State(initialValue: room.peopleDirectory ?? [])
  }

  private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

  private var filtered: [Components.Schemas.PersonCard] {
    guard !trimmed.isEmpty else { return people }
    return people.filter { card in
      card.displayName.lowercased().contains(trimmed)
        || card.relationship.lowercased().contains(trimmed)
        || card.notes.lowercased().contains(trimmed)
        || card.aliases.contains(where: { $0.lowercased().contains(trimmed) })
    }
  }

  public var body: some View {
    List {
      if let errorMessage {
        Section {
          Text(errorMessage)
            .font(Typography.caption)
            .foregroundStyle(Palette.destructive)
          Button("Try again") { Task { await reload() } }
        }
      }
      if loading && people.isEmpty && room.peopleDirectory == nil {
        Section {
          HStack(spacing: 10) {
            ProgressView()
            Text("Loading people…")
              .font(Typography.meta)
              .foregroundStyle(Palette.muted)
          }
        }
      } else if filtered.isEmpty && errorMessage == nil {
        Section {
          VStack(alignment: .leading, spacing: 6) {
            Text(trimmed.isEmpty ? "No people saved yet" : "No matching people")
              .font(Typography.name)
              .foregroundStyle(Palette.foreground)
            if trimmed.isEmpty {
              Text("Add people in your life — or tell any bot about them — and all your bots share who they are in your private chats.")
                .font(Typography.meta)
                .foregroundStyle(Palette.muted)
            } else {
              Button("Clear search") { query = "" }
            }
          }
          .padding(.vertical, 6)
        }
      } else if !filtered.isEmpty {
        Section("People your bots know") {
          ForEach(filtered, id: \.id) { person in
            personRow(person)
              .disabled(loading || busy || errorMessage != nil)
          }
        }
      }
      Section {
        Text("Shared across all of your bots in your private chats, never in shared or group chats. Renaming a person keeps their previous name as an alias.")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }
    }
    .navigationTitle("People")
    .searchable(text: $query, prompt: "Name, alias, or relationship")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button {
          showingAdd = true
        } label: {
          Label("Add person", systemImage: "plus")
        }
        .disabled(busy || loading || errorMessage != nil)
      }
    }
    .task { await reload() }
    .refreshable { if !loading && !busy { await reload() } }
    .sheet(item: $forgetting) { person in
      ConfirmSheet(
        title: "Forget \(person.displayName)?",
        message: "Botroom deletes this person’s saved details, aliases and notes. Your conversations stay as they are.",
        confirm: "Forget person"
      ) {
        await forget(person)
      }
    }
    .sheet(isPresented: $showingAdd) {
      PersonEditorSheet(initial: nil, busy: busy) { name, relationship, aliases, notes in
        await save(id: nil, displayName: name, relationship: relationship, aliases: aliases, notes: notes)
      }
    }
    .sheet(item: $editing, content: { card in
      PersonEditorSheet(initial: card, busy: busy) { name, relationship, aliases, notes in
        await save(id: card.id, displayName: name, relationship: relationship, aliases: aliases, notes: notes)
      }
    })
    .sheet(item: $mergingSource, content: { source in
      PersonMergeSheet(
        source: source,
        targets: people.filter { $0.id != source.id },
        busy: busy
      ) { target in
        await merge(source: source, target: target)
      }
    })
  }

  private func personRow(_ person: Components.Schemas.PersonCard) -> some View {
    let target: CGFloat = CardLayout.isPhone ? 44 : 28
    let mentions = person.mentionCount == 1 ? "1 mention" : "\(person.mentionCount) mentions"
    let count = Text(mentions).font(Typography.caption).foregroundStyle(Palette.muted)
    let aliases = person.aliases.isEmpty ? "" : "Also known as: \(person.aliases.joined(separator: ", "))"
    return HStack(spacing: 8) {
      Button { editing = person } label: {
        VStack(alignment: .leading, spacing: 4) {
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
              personHeader(person)
              Spacer(minLength: 0)
              count
            }
            VStack(alignment: .leading, spacing: 4) {
              personHeader(person)
              count
            }
          }
          if !aliases.isEmpty {
            Text(aliases)
              .font(Typography.caption)
              .foregroundStyle(Palette.muted)
          }
          if !person.notes.isEmpty {
            Text(person.notes)
              .font(Typography.meta)
              .foregroundStyle(Palette.foreground)
              .lineLimit(3)
          }
        }
        .multilineTextAlignment(.leading)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, minHeight: target, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("\(person.displayName), Edit")
      .accessibilityValue([person.relationship, mentions, aliases, person.notes].filter { !$0.isEmpty }.joined(separator: ", "))
      .contextMenu { personActions(person) }
      Menu { personActions(person) } label: {
        Image(systemName: "ellipsis")
          .foregroundStyle(Palette.muted)
          .frame(width: target, height: target)
          .contentShape(Rectangle())
      }
      .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
      .accessibilityLabel("More for \(person.displayName)")
    }
  }

  @ViewBuilder private func personHeader(_ person: Components.Schemas.PersonCard) -> some View {
    Text(person.displayName)
      .font(Typography.name)
      .foregroundStyle(Palette.foreground)
    if !person.relationship.isEmpty {
      Text(person.relationship)
        .font(Typography.caption)
        .foregroundStyle(Palette.muted)
        .padding(.horizontal, 8)
        .padding(.vertical, 2)
        .background(Palette.accent, in: Capsule())
    }
  }

  @ViewBuilder private func personActions(_ person: Components.Schemas.PersonCard) -> some View {
    Button("Edit", systemImage: "pencil") { editing = person }
    if people.count > 1 {
      Button("Merge into another person…", systemImage: "arrow.triangle.merge") {
        mergingSource = person
      }
    }
    Button("Forget person", systemImage: "trash", role: .destructive) {
      forgetting = person
    }
  }

  private func reload() async {
    loading = true
    errorMessage = nil
    if let loaded = await room.loadPeople() {
      people = loaded
    } else {
      errorMessage = "Couldn’t load people."
    }
    loading = false
  }

  private func save(id: String?, displayName: String, relationship: String, aliases: [String], notes: String) async -> ChangeOutcome {
    busy = true
    errorMessage = nil
    defer { busy = false }
    let outcome = await room.savePerson(id: id, displayName: displayName, aliases: aliases, relationship: relationship, notes: notes)
    if outcome == .done { await reload() }
    return outcome
  }

  private func merge(source: Components.Schemas.PersonCard, target: Components.Schemas.PersonCard) async -> ChangeOutcome {
    busy = true
    errorMessage = nil
    defer { busy = false }
    let outcome = await room.mergePerson(sourceId: source.id, targetId: target.id)
    if outcome == .done { await reload() }
    return outcome
  }

  private func forget(_ person: Components.Schemas.PersonCard) async -> ChangeOutcome {
    busy = true
    errorMessage = nil
    defer { busy = false }
    if await room.deletePerson(id: person.id) {
      people.removeAll { $0.id == person.id }
      return .done
    } else {
      return .refused("Couldn’t forget \(person.displayName). Try again.")
    }
  }
}

extension Components.Schemas.PersonCard: Identifiable {}

private struct PersonEditorSheet: View {
  let initial: Components.Schemas.PersonCard?
  let busy: Bool
  let onSave: (String, String, [String], String) async -> ChangeOutcome
  @Environment(\.dismiss) private var dismiss
  @State private var problem: String?
  @State private var name: String
  @State private var relationship: String
  @State private var aliasesText: String
  @State private var notes: String

  init(initial: Components.Schemas.PersonCard?, busy: Bool, onSave: @escaping (String, String, [String], String) async -> ChangeOutcome) {
    self.initial = initial
    self.busy = busy
    self.onSave = onSave
    _name = State(initialValue: initial?.displayName ?? "")
    _relationship = State(initialValue: initial?.relationship ?? "")
    _aliasesText = State(initialValue: (initial?.aliases ?? []).joined(separator: ", "))
    _notes = State(initialValue: initial?.notes ?? "")
  }

  var body: some View {
    NavigationStack {
      Form {
        if let problem { ProfileProblemText(problem) }
        Section("Identity") {
          TextField("Name", text: $name)
          TextField("Relationship (e.g. sister, manager)", text: $relationship)
          TextField("Aliases (comma-separated)", text: $aliasesText)
        }
        Section("Notes") {
          TextEditor(text: $notes)
            .frame(minHeight: 100)
        }
      }
      .disabled(busy)
      .interactiveDismissDisabled(busy)
      .navigationTitle(initial == nil ? "Add person" : "Edit \(initial?.displayName ?? "person")")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }.disabled(busy)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedName.isEmpty else { return }
            let aliases: [String]
            if let initial, aliasesText == initial.aliases.joined(separator: ", ") {
              aliases = initial.aliases
            } else {
              aliases = aliasesText
                .split(separator: ",")
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            }
            problem = nil
            Task {
              switch await onSave(trimmedName, relationship.trimmingCharacters(in: .whitespacesAndNewlines), aliases, notes.trimmingCharacters(in: .whitespacesAndNewlines)) {
              case .done: dismiss()
              case .refused(let message): problem = message
              case .dropped: break
              }
            }
          }
          .disabled(busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
    }
  }
}

private struct PersonMergeSheet: View {
  let source: Components.Schemas.PersonCard
  let targets: [Components.Schemas.PersonCard]
  let busy: Bool
  let onMerge: (Components.Schemas.PersonCard) async -> ChangeOutcome
  @State private var selected: Components.Schemas.PersonCard?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    if let selected {
      ConfirmSheet(
        title: "Merge \(source.displayName) into \(selected.displayName)?",
        message: "\(selected.displayName) keeps their name and any existing relationship. Botroom combines notes and aliases and removes the separate record for \(source.displayName).",
        confirm: "Merge people"
      ) {
        await onMerge(selected)
      }
    } else {
      NavigationStack {
        List {
          Section("Combine \"\(source.displayName)\" into:") {
            ForEach(targets, id: \.id) { target in
              Button {
                selected = target
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(target.displayName)
                      .font(Typography.name)
                      .foregroundStyle(Palette.foreground)
                    if !target.relationship.isEmpty {
                      Text(target.relationship)
                        .font(Typography.caption)
                        .foregroundStyle(Palette.muted)
                    }
                  }
                  Spacer()
                  Image(systemName: "arrow.triangle.merge")
                    .foregroundStyle(Palette.muted)
                }
              }
              .disabled(busy)
            }
          }
        }
        .navigationTitle("Merge person")
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel") { dismiss() }
          }
        }
      }
    }
  }
}

import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct ShareBotView: View {
  let name: String
  let face: FaceSpec
  let store: BotProfileStore
  let web: URL
  @State private var wanted: [String: Bool] = [:]
  @State private var saving = false
  @Environment(\.dismiss) private var dismiss

  private var people: [WorkspacePerson] { store.value?.otherPeople ?? [] }
  private var shared: Set<String> { Set(store.bot?.access?.sharedWith.map(\.id) ?? []) }
  private var changes: [(person: WorkspacePerson, shared: Bool)] {
    people.compactMap { person in
      guard let want = wanted[person.id], want != shared.contains(person.id) else { return nil }
      return (person, want)
    }
  }
  private var first: String { people.first?.name ?? "them" }

  var body: some View {
    NavigationStack {
      Form {
        ProfileRows {
          Section {
            HStack(spacing: 14) {
              BotFace(spec: face, size: 56).accessibilityHidden(true)
              Text(shared.isEmpty ? "\(name) is private to you until you share it." : "\(name) is shared. Turn someone off to take it back.")
                .font(Typography.meta).foregroundStyle(Palette.muted)
            }
          }
          Section {
            if people.isEmpty {
              Text("There’s no one else in this workspace yet. Sharing needs at least one other person.").font(Typography.meta).foregroundStyle(Palette.muted)
              Link("Invite someone", destination: web).foregroundStyle(Palette.primary)
            }
            ForEach(people) { person in
              Toggle(isOn: Binding(get: { wanted[person.id] ?? shared.contains(person.id) }, set: { wanted[person.id] = $0 })) {
                VStack(alignment: .leading, spacing: 2) {
                  Text(person.name).font(Typography.body)
                  if let email = person.email { Text(email).font(Typography.caption).foregroundStyle(Palette.muted) }
                }
              }
              .disabled(saving)
              .accessibilityLabel("Share with \(person.name)")
              .accessibilityIdentifier("share.\(person.id)")
            }
          }
          Section("What \(first) gets") {
            lines(["\(first)’s own chats with \(name)", "\(name) in groups \(first) is in", "\(name)’s name, face and job"], symbol: "checkmark")
          }
          Section {
            lines(["What \(name) learnt in your chats", "Its settings and model", "Your computers"], symbol: "lock")
          } header: {
            Text("Stays yours")
          } footer: {
            Text("When \(first) asks \(name) for something, it runs on \(first)’s computers and models key. \(first)’s chats with \(name) are private to \(first).")
              .font(Typography.meta).foregroundStyle(Palette.muted)
          }
          if let problem = store.problem(for: .sharing) { Section { ProfileProblemText(problem) } }
        }
      }
      .profileSheet("Share \(name)")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            saving = true
            Task {
              let outcome = await store.share(changes)
              saving = false
              if outcome == .done { dismiss() }
            }
          } label: { ActionLabel(saving ? "Saving…" : stops ? "Stop sharing" : "Share") }
          .disabled(saving || changes.isEmpty || !store.canChange)
          .accessibilityIdentifier("share.save")
        }
      }
    }
    .profileSheetSize(height: 600)
    .interactiveDismissDisabled(saving)
    .onAppear { store.clearProblem(.sharing) }
  }

  private var stops: Bool { !changes.isEmpty && changes.allSatisfy { !$0.shared } }

  private func lines(_ words: [String], symbol: String) -> some View {
    ForEach(words, id: \.self) { line in
      Label { Text(line).font(Typography.meta) } icon: {
        Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Palette.muted)
      }
    }
  }
}

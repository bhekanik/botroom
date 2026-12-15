import BotroomCore
import BotroomDesign
import SwiftUI

private struct SecretForm<Content: View>: View {
  let title: String
  let save: String
  let saving: Bool
  let ready: Bool
  let run: () -> Void
  @ViewBuilder let content: () -> Content
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form { Group { content() }.disabled(saving) }
        .formStyle(.grouped)
        .navigationTitle(title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(saving).accessibilityIdentifier("secret.cancel") }
          ToolbarItem(placement: .confirmationAction) { Button(saving ? "Saving…" : save, action: run).disabled(saving || !ready).accessibilityIdentifier("secret.save") }
        }
    }
    .interactiveDismissDisabled(saving)
    #if os(macOS)
    .frame(width: 480, height: 600)
    #else
    .presentationBackground(Palette.background)
    #endif
  }
}

struct AddSecretSheet: View {
  let vault: VaultStore
  @State private var draft: SecretDraft
  @State private var entry = SecretEntry()
  @State private var saving = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  init(vault: VaultStore, draft: SecretDraft = SecretDraft()) {
    self.vault = vault
    _draft = State(initialValue: draft)
  }

  var body: some View {
    SecretForm(title: "Add a secret", save: "Save to vault", saving: saving, ready: vault.canPress && draft.isComplete && entry.missing(draft.fields) == nil, run: save) {
      Section {
        SafetyField(label: "Label", text: limited(\.label, SecretDraft.labelLimit), placeholder: "GitHub token", identifier: "secret.label")
        SafetyField(label: "Name bots use", text: Binding(get: { draft.name }, set: { text in if text != draft.name { draft.typedName = ReplyText.prefix(text, SecretDraft.nameLimit) } }),
                        placeholder: "github_token", mono: true, identifier: "secret.name")
        SafetyField(label: "What it’s for (optional)", text: limited(\.purpose, SecretDraft.purposeLimit), placeholder: "Open pull requests on my repositories", identifier: "secret.purpose")
      } footer: {
        ModelsFootnote(lines: [.init(text: draft.nameProblem ?? "Bots write {{secret:\(draft.name.isEmpty ? "name" : draft.name)}}", problem: draft.nameProblem != nil)])
      }
      Section("What to save") {
        Picker("What to save", selection: Binding(get: { draft.kind }, set: { draft.kind = $0; entry.clear() })) {
          ForEach(SecretDraft.Kind.allCases, id: \.self) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .accessibilityIdentifier("secret.kind")
        ForEach(draft.fields) { SecretValueField(label: $0.label, field: $0, entry: entry) }
      }
      .modifier(SecretVisit(entry: entry))
      SecretUseSection(use: $draft.use, hosts: "api.github.com", programs: "gh", note: "Anywhere else asks you first, even on a Full-access computer.")
      SecretBotsSection(use: $draft.use, bots: vault.value?.bots ?? [], nothing: "You don’t own any bots yet. You can allow one later with Edit.",
                        unscoped: "None yet: no bot can use it until you switch one on.")
      Section {
        if let problem { Text(problem).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("secret.problem") }
        if problem != nil, !vault.canChange, !saving { Button("Check again") { Task { await vault.refresh() } }.accessibilityIdentifier("secret.retry") }
      } footer: {
        Label("Goes straight to your encrypted vault. Bots you allow use it by name but never see it, and it isn’t added to any chat.", systemImage: "lock")
          .font(.footnote).foregroundStyle(Palette.muted)
      }
    }
    .onDisappear { entry.clear(); vault.abandon(.add) }
  }

  private func limited(_ path: WritableKeyPath<SecretDraft, String>, _ limit: Int) -> Binding<String> {
    Binding(get: { draft[keyPath: path] }, set: { draft[keyPath: path] = ReplyText.prefix($0, limit) })
  }

  private func save() {
    guard draft.isComplete, entry.missing(draft.fields) == nil else { return }
    let values = entry.take(draft.fields)
    saving = true
    problem = nil
    Task {
      let outcome = await vault.add(draft, values: values)
      saving = false
      if case .refused(let words) = outcome { problem = words }
      if outcome == .done { dismiss() }
    }
  }
}

struct ReplaceSecretSheet: View {
  let vault: VaultStore
  let secret: VaultSecret
  @State private var entry = SecretEntry()
  @State private var saving = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    SecretForm(title: secret.label, save: "Replace value", saving: saving, ready: vault.canPress && entry.missing(secret.fields) == nil, run: save) {
      Section {
        ForEach(secret.fields) { SecretValueField(label: "New \($0.label.lowercased())", field: $0, entry: entry) }
      }
      .modifier(SecretVisit(entry: entry))
      if let problem {
        Section {
          Text(problem).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("secret.problem")
          if !vault.canChange, !saving { Button("Check again") { Task { await vault.refresh() } }.accessibilityIdentifier("secret.retry") }
        }
      }
    }
    .onDisappear { entry.clear(); vault.abandon(.secret(secret.name)) }
  }

  private func save() {
    guard entry.missing(secret.fields) == nil else { return }
    let values = entry.take(secret.fields)
    saving = true
    problem = nil
    Task {
      let outcome = await vault.replace(secret, values: values)
      saving = false
      if case .refused(let words) = outcome { problem = words }
      if outcome == .done { dismiss() }
    }
  }
}

struct EditSecretSheet: View {
  let vault: VaultStore
  let secret: VaultSecret
  @State private var deleting = false
  @State private var use: SecretUse
  @State private var saving = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  init(vault: VaultStore, secret: VaultSecret) {
    self.vault = vault
    self.secret = secret
    _use = State(initialValue: SecretUse(secret))
  }

  var body: some View {
    SecretForm(title: secret.label, save: "Save", saving: saving, ready: vault.canPress && use.problem == nil, run: save) {
      SecretBotsSection(use: $use, bots: vault.value?.choices(for: secret) ?? [], nothing: "You don’t own any bots yet.", unscoped: nil)
      SecretUseSection(use: $use, hosts: "imap.gmail.com, api.github.com", programs: "curl, gh",
                       note: "Now: \(secret.uses). A command that sends it anywhere else waits for your approval, even on a Full-access computer.")
      Section {
        if let problem {
          Text(problem).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("secret.problem")
          if !vault.canChange, !saving { Button("Check again") { Task { await vault.refresh() } }.accessibilityIdentifier("secret.retry") }
        }
        Button("Delete", role: .destructive) { deleting = true }.foregroundStyle(Palette.destructive).accessibilityIdentifier("secret.delete")
      }
    }
    .sheet(isPresented: $deleting) {
      ConfirmSheet(title: "Delete \(secret.label)?", message: "Bots that use it stop working with it until you add it again. The value is removed from the vault. The activity record stays.",
                   confirm: "Delete secret", cancel: "Keep it") {
        let outcome = await vault.delete(secret)
        if outcome == .done { dismiss() }
        return outcome
      }
    }
    .onDisappear { vault.abandon(.secret(secret.name)) }
  }

  private func save() {
    saving = true
    problem = nil
    Task {
      let outcome = await vault.set(use, for: secret)
      saving = false
      if case .refused(let words) = outcome { problem = words }
      if outcome == .done { dismiss() }
    }
  }
}

private struct SecretBotsSection: View {
  @Binding var use: SecretUse
  let bots: [VaultBot]
  let nothing: String
  let unscoped: String?

  var body: some View {
    Section {
      Toggle(isOn: $use.allBots) {
        Text("All your bots")
        Text("Including bots you make later").font(.footnote).foregroundStyle(Palette.muted)
      }
      .accessibilityIdentifier("secret.allBots")
      if bots.isEmpty { Text(nothing).foregroundStyle(Palette.muted) }
      ForEach(bots) { bot in
        Toggle(bot.name, isOn: Binding(get: { use.allBots || use.botIds.contains(bot.id) }, set: { on in
          if on { use.botIds.insert(bot.id) } else { use.botIds.remove(bot.id) }
        }))
        .disabled(use.allBots)
        .accessibilityIdentifier("secret.bot.\(bot.id)")
      }
    } header: {
      Text("Bots that can use it")
    } footer: {
      if let unscoped, !bots.isEmpty, !use.allBots, use.botIds.isEmpty { ModelsFootnote(lines: [.init(text: unscoped)]) }
    }
  }
}

private struct SecretUseSection: View {
  @Binding var use: SecretUse
  let hosts: String
  let programs: String
  let note: String

  var body: some View {
    Section {
      SafetyField(label: "Websites and servers it may be sent to", text: $use.hosts, placeholder: hosts, mono: true, identifier: "secret.hosts")
      SafetyField(label: "Programs that may use it", text: $use.programs, placeholder: programs, mono: true, identifier: "secret.programs")
    } footer: {
      ModelsFootnote(lines: (use.problem.map { [.init(text: $0, problem: true)] } ?? []) + [.init(text: note)])
    }
  }
}

private struct SecretValueField: View {
  let label: String
  let field: CredentialAsk.Field
  let entry: SecretEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(.footnote).foregroundStyle(Palette.muted).accessibilityHidden(true)
      Group {
        if field.secret {
          SecureField(label, text: value)
        } else {
          TextField(label, text: value)
            .autocorrectionDisabled()
            #if os(iOS)
            .textInputAutocapitalization(.never)
            #endif
        }
      }
      .labelsHidden()
      .modifier(CardField())
      .privacySensitive()
      .accessibilityLabel(label)
      .accessibilityIdentifier("secret.value.\(field.name)")
    }
  }

  private var value: Binding<String> { Binding(get: { entry[field.name] }, set: { entry[field.name] = $0 }) }
}

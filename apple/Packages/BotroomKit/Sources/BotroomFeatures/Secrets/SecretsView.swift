import BotroomCore
import BotroomDesign
import SwiftUI

struct SecretsView: View {
  let vault: VaultStore
  let policy: PolicyStore
  let address: BotroomAddress
  @State private var sheet: SecretSheet?

  var body: some View {
    Form {
      if let value = vault.value {
        Section {
          Button { sheet = .add } label: { Label("Add secret", systemImage: "plus") }
            .disabled(!value.available)
            .accessibilityIdentifier("secrets.add")
          if value.shown.isEmpty, value.unreadable == 0 { nothing }
          ForEach(value.shown) { row($0) }
          if value.unreadable > 0 { WebRow(title: "Open the other secrets on the web", url: address.url("/?settings=secrets"), identifier: "secrets.web") }
        } header: {
          Text("Your secrets")
        } footer: {
          if !value.available { ModelsFootnote(lines: [.init(text: storage)]) }
        }
        if sheet == nil, let problem = vault.problem {
          Section { SafetyProblem(message: problem, busy: vault.busy, identifier: "secrets.problem") { Task { await vault.refresh() } } }
        }
      } else if let problem = vault.problem {
        Section("Secrets") { SafetyProblem(message: "Couldn’t load your secrets. \(problem)", busy: vault.busy, words: Copy.tryAgain, identifier: "secrets.problem") { Task { await vault.refresh() } } }
      } else {
        Section("Secrets") { Text("Loading…").foregroundStyle(.secondary) }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Keys and passwords")
    .task { await vault.watch() }
    .task { await policy.watch() }
    .sheet(item: $sheet) { sheet in
      switch sheet {
      case .add: AddSecretSheet(vault: vault)
      case .replace(let secret): ReplaceSecretSheet(vault: vault, secret: secret)
      case .edit(let secret): EditSecretSheet(vault: vault, secret: secret)
      }
    }
    .onChange(of: vault.settledLate) { _, change in
      guard change != nil else { return }
      vault.acknowledgeSettled()
      sheet = nil
    }
  }

  private var storage: String {
    policy.value?.owner == false
      ? "\(policy.value?.ownerName ?? "The workspace owner") needs to finish setting up Botroom before it can save secrets."
      : "Botroom can’t save secrets yet because the server has no secret to encrypt them with. Set BETTER_AUTH_SECRET to a random string of at least 16 characters in the server’s environment, then restart Botroom."
  }

  private func row(_ secret: VaultSecret) -> some View {
    let last = secret.lastUsed.map { "Last used \(SafetyDay.time($0))" } ?? "Never used"
    let help = [secret.name, secret.bots, last, secret.readable ? nil : "Can’t be read, replace it"].compactMap { $0 }.joined(separator: " · ")
    return HStack(spacing: 10) {
      Circle().fill(secret.readable ? Palette.info : Palette.rosterInput).frame(width: 8, height: 8).accessibilityHidden(true)
      SafetyRow(title: secret.label, help: help) {
        Menu {
          Button("Replace") { sheet = .replace(secret) }
          Button("Edit") { sheet = .edit(secret) }
        } label: {
          Image(systemName: "ellipsis").foregroundStyle(Palette.muted).frame(width: CardLayout.isPhone ? 44 : 28, height: CardLayout.isPhone ? 44 : 24).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .disabled(vault.pending != nil)
        .accessibilityLabel("More about \(secret.label)")
        .accessibilityIdentifier("secrets.\(secret.name)")
      }
    }
  }

  private var nothing: some View {
    VStack(spacing: 8) {
      Image(systemName: "key").imageScale(.large).foregroundStyle(Palette.muted).accessibilityHidden(true)
      Text("No secrets yet")
      Text("Add a password or key here, or a bot asks in the chat when it needs one. Either way it’s saved encrypted, and bots can use a secret but never see it.")
        .font(.footnote).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 16)
    .accessibilityElement(children: .combine)
  }
}

enum SecretSheet: Identifiable {
  case add, replace(VaultSecret), edit(VaultSecret)
  var id: String {
    switch self {
    case .add: "add"
    case .replace(let secret): "replace-\(secret.name)"
    case .edit(let secret): "edit-\(secret.name)"
    }
  }
}

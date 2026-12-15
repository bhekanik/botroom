import BotroomCore
import BotroomDesign
import SwiftUI

struct AllowedSection: View {
  let center: SafetyCenter
  let value: SafetyWorkspace
  let web: URL
  @Binding var sheet: SafetySheetItem?

  private var trust: TrustStore { center.trust }

  var body: some View {
    Section {
      if let ledger = trust.value {
        if !value.grantable.isEmpty {
          Button { sheet = .add } label: { Label("Allow a destination", systemImage: "plus") }
            .accessibilityIdentifier("safety.allow")
        }
        let empty = ledger.capabilities.isEmpty && ledger.unreadable == 0 && value.fileGrants.isEmpty
        if empty { nothing }
        ForEach(ledger.capabilities.sorted { value.name(of: $0.botId).localizedCompare(value.name(of: $1.botId)) == .orderedAscending }) { row($0) }
        if ledger.unreadable > 0 { WebRow(title: "Open the other grants on the web", url: web, identifier: "safety.allowed.web") }
      } else if trust.problem == nil {
        SafetyRow(title: "Loading what is allowed…")
      } else {
        SafetyRow(title: "What is allowed isn’t available right now", help: trust.problem) {
          RowAction(words: Copy.tryAgain, identifier: "safety.allowed.retry") { Task { await trust.refresh() } }.disabled(trust.busy)
        }
      }
      ForEach(value.fileGrants) { file($0) }
      if trust.value != nil, trust.problemTarget == nil, let problem = trust.problem {
        SafetyProblem(message: problem, busy: trust.busy, identifier: "safety.allowed.problem") { Task { await trust.refresh() } }
      }
    } header: {
      Text("Allowed")
    }
  }

  private func row(_ capability: Capability) -> some View {
    let manages = value.canManage(capability.botId)
    let bot = value.name(of: capability.botId)
    let scopeName = capability.isEveryBot ? "All of your bots" : bot
    let details = [bot, capability.dataWords] + capability.limits + [capability.lasts(SafetyDay.long), capability.lastUsed()]
    return SafetyRow(title: "\(capability.verb) \(capability.to)", help: details.joined(separator: " · "), note: manages ? nil : value.ownerOnly(capability.botId),
                     problem: sheet == nil ? trust.problem(for: .capability(capability.id)) : nil) {
      VStack(alignment: .trailing, spacing: 0) {
        if trust.problem(for: .capability(capability.id)) != nil, !trust.canChange, !trust.busy {
          RowAction(words: "Check again", identifier: "safety.check.\(capability.id)") { Task { await trust.refresh() } }
        } else if manages {
          RowAction(words: trust.pending == .revoke(capability) ? "Revoking…" : "Revoke", destructive: true, label: "Revoke \(bot) \(capability.name)", identifier: "safety.revoke.\(capability.id)") {
            sheet = .revokeCapability(capability, scopeName: scopeName)
          }
          .disabled(!trust.canPress)
        }
        if !capability.isDescribed {
          Link(destination: web) { OpensWeb().frame(width: CardLayout.isPhone ? 44 : 28, height: CardLayout.isPhone ? 44 : 24) }
            .opensTheWeb()
            .accessibilityLabel("This grant has a limit the app can’t show. Open on the web")
            .accessibilityIdentifier("safety.grant.web.\(capability.id)")
        }
      }
    }
  }

  private func file(_ grant: FileGrant) -> some View {
    SafetyRow(title: grant.title, help: "\(value.bot(grant.botId)?.name ?? grant.botId) · \(value.computerName(grant.workerId) ?? grant.workerId)", problem: sheet == nil ? center.policy.problem(for: .file(grant)) : nil) {
      RowAction(words: center.policy.pending == .revokeFile(grant) ? "Revoking…" : "Revoke", destructive: true, label: "Revoke \(grant.title)", identifier: "safety.file.\(grant.id)") {
        sheet = .revokeFile(grant, revision: value.policy?.revision ?? 0, words: .init(
          title: "Revoke this file access?", message: "The bot can’t start new work with it, and work already sent is asked to stop.", confirm: "Revoke access", cancel: "Keep access"))
      }
      .disabled(!center.policy.canPress)
    }
  }

  @ViewBuilder private var nothing: some View {
    SafetyRow(title: "Nothing is allowed yet.", help: "Allow a read or a send from an approval card and it appears here.")
    DisclosureGroup("How this works") {
      Text("After a reply reads mail, a calendar, a file or the web, a send or a read of a new place stops on a card. Three things pass without one: a bot’s own computer opening public websites, reading an account you connected, and a lookup that carries nothing private. **Run once** allows that one action. **Grant** lets that bot make the same crossing again, to that destination only, until it expires or you revoke it here.")
        .font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
    }
  }
}

struct AddCapabilitySheet: View {
  let trust: TrustStore
  let policy: PolicyStore
  @State private var draft: CapabilityDraft
  @State private var busy = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss
  private static let title = "Grant this crossing?"

  init(trust: TrustStore, policy: PolicyStore, draft: CapabilityDraft? = nil) {
    self.trust = trust
    self.policy = policy
    _draft = State(initialValue: draft ?? CapabilityDraft(botId: policy.value?.grantable.first?.id ?? ""))
  }

  private var bots: [SafetyBot] { policy.value?.grantable ?? [] }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          #if os(macOS)
          Text(Self.title).font(Typography.name).accessibilityAddTraits(.isHeader)
          #endif
          card
          if let problem {
            Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("grant.notice")
          }
          buttons
        }
        .padding(16)
      }
      .background(Palette.background)
      .navigationTitle(Self.title)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      #endif
    }
    .interactiveDismissDisabled(busy)
    #if os(macOS)
    .frame(width: 480, height: 720)
    #else
    .presentationBackground(Palette.background)
    #endif
    .onDisappear { trust.abandon(.add) }
    .onChange(of: draft) { _, _ in problem = nil }
    .onChange(of: bots) { _, next in
      if draft.botId.isEmpty || !next.contains(where: { $0.id == draft.botId }) {
        draft.botId = next.first?.id ?? ""
      }
    }
  }

  private var card: some View {
    VStack(alignment: .leading, spacing: 12) {
      field("Bot") {
        if draft.scope == .account {
          Text(GrantScope.account.words).font(Typography.meta)
        } else {
          Picker("Bot", selection: $draft.botId) { ForEach(bots) { Text($0.name).tag($0.id) } }
            .pickerStyle(.menu).labelsHidden().tint(Palette.foreground).accessibilityIdentifier("grant.bot")
        }
      }
      line
      GrantChoices(label: "Crossing", list: CapabilityDraft.Crossing.allCases, chosen: draft.crossing, identifier: "crossing", words: \.words) { draft.crossing = $0 }
      line
      field("To") {
        TextField("To", text: $draft.destination, prompt: Text(draft.placeholder).foregroundStyle(Palette.muted)).modifier(CardField())
          .font(Typography.mono)
          .autocorrectionDisabled()
          #if os(iOS)
          .textInputAutocapitalization(.never).keyboardType(.emailAddress)
          #endif
          .accessibilityLabel("To").accessibilityIdentifier("grant.to")
      }
      if !draft.methods.isEmpty { TrustRows(rows: [TrustRow(name: "Method", words: draft.methods.joined(separator: ", "))]) }
      line
      if draft.crossing == .read {
        GrantChoices(label: "Data", list: ["private", "public"], chosen: draft.readsPrivate ? "private" : "public", identifier: "data", words: \.dataWords) { draft.readsPrivate = $0 == "private" }
      } else {
        TrustRows(rows: [TrustRow(name: "Data", words: draft.dataWords)])
      }
      line
      GrantChoices(label: "Scope", list: GrantScope.allCases, chosen: draft.scope, identifier: "scope", words: \.words) { draft.scope = $0 }
      Text("Every bot you own, or just this one.").font(Typography.meta).foregroundStyle(Palette.muted)
      line
      GrantChoices(label: "Expires", list: draft.expiries, chosen: draft.expiry, identifier: "expiry", words: \.words) { draft.picked = $0 }
    }
    .disabled(busy)
    .padding(16)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border, lineWidth: 1))
  }

  private var line: some View { Divider().overlay(Palette.border) }

  private func field(_ name: String, @ViewBuilder _ content: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(name).font(Typography.caption).foregroundStyle(Palette.muted)
      content()
    }
  }

  @ViewBuilder private var buttons: some View {
    let cancel = CardButton(label: Copy.cancel, kind: .secondary, dimmed: busy ? 0.4 : 1, identifier: "grant.cancel") { dismiss() }.disabled(busy)
    let confirm = CardButton(label: busy ? "Granting…" : "Grant", kind: .primary, dimmed: busy ? 0.6 : 1, identifier: "grant.confirm", action: grant).disabled(busy)
    if CardLayout.isPhone { VStack(spacing: 8) { confirm; cancel } } else { HStack(spacing: 8) { Spacer(); cancel; confirm } }
  }

  private func grant() {
    busy = true
    problem = nil
    Task {
      let outcome = await trust.grant(draft, names: policy.value)
      busy = false
      switch outcome {
      case .done: dismiss()
      case .refused(let words): problem = words
      case .dropped: break
      }
    }
  }
}

private extension String {
  var dataWords: String { CapabilityDraft.data(self == "private") }
}

struct GrantChoices<Choice: Hashable>: View {
  let label: String
  let list: [Choice]
  let chosen: Choice
  let identifier: String
  let words: KeyPath<Choice, String>
  let pick: (Choice) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(label).font(Typography.caption).foregroundStyle(Palette.muted)
      ForEach(list, id: \.self) { choice in
        ChoiceRow(words: choice[keyPath: words], chosen: choice == chosen, identifier: "grant.\(identifier).\(Self.key(choice))") { pick(choice) }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(label)
  }

  private static func key(_ choice: Choice) -> String {
    if let raw = choice as? any RawRepresentable<String> { return raw.rawValue }
    return String(describing: choice)
  }
}

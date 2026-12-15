import BotroomCore
import BotroomDesign
import SwiftUI

struct SafetyView: View {
  let center: SafetyCenter
  let address: BotroomAddress
  let nerd: Bool
  @State private var sheet: SafetySheetItem?

  private var policy: PolicyStore { center.policy }
  private var trust: TrustStore { center.trust }

  var body: some View {
    Form {
      if let problem = pageProblem { Section { SafetyProblem(message: problem, busy: policy.busy) { Task { await policy.refresh() } } } }
      if let value = policy.value {
        if let rules = value.policy {
          AutoReviewSection(store: policy, value: value, policy: rules, sheet: $sheet)
          RulesSection(store: policy, value: value, policy: rules, web: web, sheet: $sheet)
          AllowedSection(center: center, value: value, web: web, sheet: $sheet)
          if let ledger = trust.value, !ledger.reach.isEmpty { ReachSection(ledger: ledger, value: value) }
          SafetyComputersSection(value: value, computers: trust.value?.computers, web: address.url("/?settings=computers"))
          Section {
            SettingsPageLink {
              SecretsView(vault: center.vault, policy: policy, address: address)
            } label: {
              SafetyRow(title: "Keys and passwords", help: "Passwords and keys your bots use on websites. Each tool keeps its own key on its own page.")
            }
            .accessibilityIdentifier("safety.secrets")
            let entries = AuditEntry.all(ledger: trust.value, workspace: value, vault: center.vault.value)
            if !entries.isEmpty {
              SettingsPageLink("Audit") { SafetyAuditView(center: center, nerd: nerd) }.accessibilityIdentifier("safety.audit")
            }
          }
          if nerd, let numbers = trust.value?.numbers { TrustNumbersSection(numbers: numbers) }
        } else {
          Section { Text("Safety isn’t available from this server.").foregroundStyle(Palette.muted) }
        }
      } else if policy.problem == nil {
        Section { Text("Loading…").foregroundStyle(.secondary) }
      }
    }
    .formStyle(.grouped)
    .safeAreaInset(edge: .bottom, spacing: 0) { if let words = trust.notice { TabNotice(words: words) { trust.dismissNotice() } } }
    .navigationTitle("Safety")
    .task { await policy.watch() }
    .task { await trust.watch() }
    .task { await center.vault.watch() }
    .sheet(item: $sheet) { SafetySheetContent(item: $0, center: center) }
    .onChange(of: policy.settledLate) { _, change in
      guard change != nil else { return }
      policy.acknowledgeSettled()
      sheet = nil
    }
    .onChange(of: trust.settledLate) { _, change in
      guard let change else { return }
      trust.acknowledgeSettled()
      if case .grant = change { sheet = nil }
      if case .revoke = change { sheet = nil }
    }
  }

  private var web: URL { address.url("/?settings=safety") }

  private var pageProblem: String? {
    guard let problem = policy.problem else { return nil }
    if policy.value == nil { return "Couldn’t load Safety. \(problem)" }
    return policy.problemTarget == nil ? problem : nil
  }
}

enum SafetySheetItem: Identifiable {
  case reviewOff(revision: Int)
  case rule(PolicyRule?, botId: String, revision: Int)
  case removeRule(PolicyRule, revision: Int, words: String)
  case revokeFile(FileGrant, revision: Int, words: FileWords)
  case revokeCapability(Capability, scopeName: String)
  case add

  struct FileWords {
    let title: String
    let message: String
    let confirm: String
    let cancel: String
  }

  var id: String {
    switch self {
    case .reviewOff: "review"
    case .rule(let rule, _, _): "rule-\(rule?.id ?? "new")"
    case .removeRule(let rule, _, _): "remove-\(rule.id)"
    case .revokeFile(let grant, _, _): "file-\(grant.id)"
    case .revokeCapability(let capability, _): "capability-\(capability.id)"
    case .add: "add"
    }
  }
}

struct SafetySheetContent: View {
  let item: SafetySheetItem
  let center: SafetyCenter

  private var policy: PolicyStore { center.policy }

  var body: some View {
    switch item {
    case .reviewOff(let revision):
      ConfirmSheet(title: ReviewWords.confirmOffTitle, message: ReviewWords.confirmOffBody, confirm: "Turn off", cancel: "Keep it on") {
        await policy.set(.review(false), revision: revision)
      }
      .onDisappear { policy.abandon(.review) }
    case .rule(let rule, let botId, let revision):
      RuleSheet(store: policy, rule: rule, botId: botId, revision: revision)
    case .removeRule(let rule, let revision, let words):
      ConfirmSheet(title: "Remove this rule?", message: words, confirm: "Remove rule", cancel: "Keep rule") { await policy.set(.remove(rule), revision: revision) }
        .onDisappear { policy.abandon(.rule(rule.id)) }
    case .revokeFile(let grant, let revision, let words):
      ConfirmSheet(title: words.title, message: words.message, confirm: words.confirm, cancel: words.cancel) { await policy.set(.revokeFile(grant), revision: revision) }
        .onDisappear { policy.abandon(.file(grant)) }
    case .revokeCapability(let capability, let scopeName):
      ConfirmSheet(title: "Revoke this grant?", message: "\(scopeName) will stop being allowed to \(capability.name). The next request will ask again.", confirm: "Revoke grant", cancel: "Keep grant") {
        await center.trust.revoke(capability)
      }
      .onDisappear { center.trust.abandon(.capability(capability.id)) }
    case .add:
      AddCapabilitySheet(trust: center.trust, policy: policy)
    }
  }
}

struct AutoReviewSection: View {
  let store: PolicyStore
  let value: SafetyWorkspace
  let policy: PolicySnapshot
  @Binding var sheet: SafetySheetItem?

  var body: some View {
    Section {
      Toggle(isOn: Binding(get: { store.reviewOn }, set: { on in
        if on { Task { await store.set(.review(true), revision: policy.revision) } } else { sheet = .reviewOff(revision: policy.revision) }
      })) {
        Text(ReviewWords.title)
        Text(policy.autoReview ? ReviewWords.help : ReviewWords.offHelp).font(.footnote).foregroundStyle(Palette.muted)
      }
      .disabled(!value.owner || !store.canPress)
      .accessibilityIdentifier("safety.review")
      if let problem = store.problem(for: .review) { SafetyProblem(message: problem, busy: store.busy) { Task { await store.refresh() } } }
    } footer: {
      if !value.owner { ModelsFootnote(lines: [.init(text: ReviewWords.ownerOnly)]) }
    }
  }
}

struct RulesSection: View {
  let store: PolicyStore
  let value: SafetyWorkspace
  let policy: PolicySnapshot
  let web: URL
  @Binding var sheet: SafetySheetItem?
  @State private var words = ""

  var body: some View {
    Section {
      Button { sheet = .rule(nil, botId: "", revision: policy.revision) } label: { Label("New rule", systemImage: "plus") }
        .disabled(policy.catalog.isEmpty)
        .accessibilityIdentifier("safety.rule.new")
      if policy.catalog.isEmpty {
        Text("Rule options aren’t available from this server.").font(.footnote).foregroundStyle(Palette.muted)
      }
      if !policy.rules.isEmpty {
        TextField("Find rules", text: $words, prompt: Text("Find rules by action, path or bot").foregroundStyle(Palette.muted))
          .labelsHidden()
          .autocorrectionDisabled()
          .accessibilityLabel("Find rules by action, path or bot")
          .accessibilityIdentifier("safety.rule.find")
      }
      let shown = policy.rules.filter { $0.found(by: words, botName: value.bot($0.botId)?.name) }
      if shown.isEmpty {
        SafetyRow(title: policy.rules.isEmpty ? "No rules yet" : "No rules match", help: "Built-in defaults and each computer’s access level still apply.")
      }
      ForEach(shown) { row($0) }
      if policy.unreadable > 0 { WebRow(title: "Open the other rules on the web", url: web, identifier: "safety.rule.web") }
      if case .rule(let id) = store.problemTarget, sheet == nil, id == nil || !policy.rules.contains(where: { $0.id == id }), let problem = store.problem {
        SafetyProblem(message: problem, busy: store.busy) { Task { await store.refresh() } }
      }
    } header: {
      Text("Rules")
    } footer: {
      ModelsFootnote(lines: [.init(text: "Deny wins. A rule for one bot can’t loosen an Ask or Deny that covers all bots, and no rule adds tools or sign-ins a computer doesn’t have. “Run a command on a computer” rules apply on computers with Full access.")])
    }
  }

  private func row(_ rule: PolicyRule) -> some View {
    let who = value.bot(rule.botId)?.name ?? (rule.botId == nil ? "All bots" : "Unknown bot")
    return SafetyRow(title: rule.title, help: "\(rule.place) · \(who)", note: rule.hosts != nil && value.trustOn ? "Not used. Reads are granted under Allowed, below." : nil,
                     problem: sheet == nil ? store.problem(for: .rule(rule.id)) : nil) {
      let edits = value.canEdit(rule), removes = value.canChange(rule)
      if edits || removes || !rule.isDescribed {
        Menu {
          if edits { Button("Edit") { sheet = .rule(rule, botId: "", revision: policy.revision) } }
          if removes {
            Button("Remove", role: .destructive) {
              sheet = .removeRule(rule, revision: policy.revision, words: "\(rule.summary). \(ReviewWords.removed(rule, reviewOn: policy.autoReview))")
            }
          }
          if !rule.isDescribed { Link("Open on the web", destination: web).opensTheWeb() }
        } label: {
          Image(systemName: "ellipsis").foregroundStyle(Palette.muted).frame(width: CardLayout.isPhone ? 44 : 28, height: CardLayout.isPhone ? 44 : 24).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .disabled(store.pending != nil)
        .accessibilityLabel("More about \(rule.title)")
        .accessibilityIdentifier("safety.rule.\(rule.id)")
      }
    }
  }
}

struct ReachSection: View {
  let ledger: TrustLedger
  let value: SafetyWorkspace
  @State private var botId: String?

  private var shown: BotReach? { ledger.reach.first { $0.botId == botId } ?? ledger.reach.first }

  var body: some View {
    if let shown {
      Section("What this bot can reach") {
        if ledger.reach.count > 1 {
          Picker("Bot", selection: Binding(get: { shown.botId }, set: { botId = $0 })) {
            ForEach(ledger.reach) { Text($0.botName).tag($0.botId) }
          }
          .accessibilityIdentifier("safety.reach.bot")
        } else {
          LabeledContent("Bot", value: shown.botName)
        }
        SafetyRow(title: "Private data", help: shown.privateData.line("private data", SafetyDay.long))
        SafetyRow(title: "Outside content", help: shown.outside.line("outside content", SafetyDay.long))
        SafetyRow(title: "Where it can send or read", help: exits(shown))
      }
    }
  }

  private func exits(_ reach: BotReach) -> String {
    let own = BoundaryWords.own(host: value.host(ofBot: reach.botId), in: ledger.computers)
    let list = reach.exits.isEmpty ? TrustLedger.noGrants : reach.exits.map(\.line).joined(separator: " · ")
    return [list, own].compactMap { $0 }.joined(separator: reach.exits.isEmpty ? " " : " · ")
  }
}

struct SafetyComputersSection: View {
  let value: SafetyWorkspace
  let computers: [ComputerBoundary]?
  let web: URL

  var body: some View {
    if !value.computers.isEmpty {
      Section("Computers") {
        ForEach(value.computers) { computer in
          Link(destination: web) {
            SafetyRow(title: computer.title, help: BoundaryWords.help(computers?.first { $0.id == computer.id })) {
              HStack(spacing: 6) {
                Text(BoundaryWords.access(computer.access)).foregroundStyle(Palette.muted)
                OpensWeb()
              }
            }
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityHint("Opens Botroom on the web")
          .accessibilityIdentifier("safety.computer.\(computer.id)")
        }
      }
    }
  }
}

struct TrustNumbersSection: View {
  let numbers: TrustNumbers

  var body: some View {
    Section {
      if numbers.lines.isEmpty { SafetyRow(title: TrustNumbers.empty) }
      ForEach(numbers.lines) { SafetyRow(title: $0.label, help: $0.help) }
    } header: {
      HStack {
        Text("Approval numbers")
        Spacer()
        Text("Last \(numbers.days) days").foregroundStyle(Palette.muted)
      }
    } footer: {
      if !numbers.lines.isEmpty, !numbers.notes.isEmpty { ModelsFootnote(lines: numbers.notes.map { .init(text: $0) }) }
    }
  }
}

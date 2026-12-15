import BotroomCore
import BotroomDesign
import SwiftUI

struct PermissionsSheet: View {
  let botId: String
  let name: String
  let room: RoomStore
  var openSettings: (SettingsPlace) -> Void = { _ in }
  @State private var sheet: SafetySheetItem?
  @Environment(\.dismiss) private var dismiss

  private var center: SafetyCenter { room.safety }
  private var store: PolicyStore { center.policy }

  var body: some View {
    NavigationStack {
      Form {
        if let value = store.value, let policy = value.policy {
          own(value, policy)
          inherited(policy)
          grants(value, policy)
        } else if let problem = store.problem {
          Section { SafetyProblem(message: problem, busy: store.busy) { Task { await store.refresh() } } }
        } else {
          Section { Text(store.value == nil ? "Loading…" : "Safety isn’t available from this server.").foregroundStyle(Palette.muted) }
        }
      }
      .formStyle(.grouped)
      .navigationTitle("Permissions")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("permissions.done") } }
    }
    #if os(macOS)
    .frame(width: 520, height: 560)
    #endif
    .task { await store.watch() }
    .sheet(item: $sheet) { SafetySheetContent(item: $0, center: center) }
    .onChange(of: store.settledLate) { _, change in
      guard change != nil else { return }
      store.acknowledgeSettled()
      sheet = nil
    }
  }

  private func own(_ value: SafetyWorkspace, _ policy: PolicySnapshot) -> some View {
    Section {
      Button { sheet = .rule(nil, botId: botId, revision: policy.revision) } label: { Label("New rule", systemImage: "plus") }
        .disabled(policy.catalog.isEmpty)
        .accessibilityIdentifier("permissions.new")
      if policy.catalog.isEmpty {
        Text("Rule options aren’t available from this server.").font(.footnote).foregroundStyle(Palette.muted)
      }
      let rules = policy.rules.filter { $0.botId == botId }
      if rules.isEmpty { Text("No rules just for \(name). The global rules and defaults apply.").foregroundStyle(Palette.muted) }
      ForEach(rules) { rule in
        let action = RuleWords.action(rule.action)
        let lowerAction = action.lowercased()
        SafetyRow(title: "\(RuleWords.short(rule.decision)) · \(action)", help: rule.place, problem: sheet == nil ? store.problem(for: .rule(rule.id)) : nil) {
          HStack(spacing: 16) {
            if value.canEdit(rule) {
              RowAction(words: "Edit", label: "Edit \(lowerAction) rule", identifier: "permissions.edit.\(rule.id)") { sheet = .rule(rule, botId: botId, revision: policy.revision) }
            }
            RowAction(words: "Remove", destructive: true, label: "Remove \(lowerAction) rule", identifier: "permissions.remove.\(rule.id)") {
              sheet = .removeRule(rule, revision: policy.revision, words: "\(name) falls back to the global rules and defaults for \(lowerAction).")
            }
          }
          .disabled(store.pending != nil)
        }
      }
    } header: {
      Text("\(name)’s rules")
    } footer: {
      ModelsFootnote(lines: [.init(text: "Deny wins. \(name)’s rules can narrow the global ones but never widen an explicit Ask or Deny.")])
    }
  }

  private func inherited(_ policy: PolicySnapshot) -> some View {
    Section("Inherited from global rules") {
      let rules = policy.rules.filter { $0.botId == nil }
      if rules.isEmpty { Text("No global rules. Catalog defaults apply.").foregroundStyle(Palette.muted) }
      ForEach(rules) { SafetyRow(title: "\(RuleWords.short($0.decision)) · \(RuleWords.action($0.action))", help: $0.place) }
      Button { openSettings(.safety) } label: { Text("Edit global rules in Settings → Safety").foregroundStyle(Palette.primary) }
        .buttonStyle(.plain)
        .accessibilityIdentifier("permissions.manage")
    }
  }

  @ViewBuilder private func grants(_ value: SafetyWorkspace, _ policy: PolicySnapshot) -> some View {
    let grants = value.fileGrants.filter { $0.botId == botId }
    if !grants.isEmpty {
      Section("Computer access grants") {
        ForEach(grants) { grant in
          SafetyRow(title: grant.key, help: value.computerName(grant.workerId) ?? "A paired computer", problem: sheet == nil ? store.problem(for: .file(grant)) : nil) {
            RowAction(words: "Revoke", destructive: true, label: "Revoke \(grant.key)", identifier: "permissions.revoke.\(grant.id)") {
              sheet = .revokeFile(grant, revision: policy.revision, words: .init(
                title: "Revoke this access?", message: "\(name) loses \(RuleWords.action(grant.action).lowercased()) access to \(grant.workspaceId) immediately.", confirm: "Revoke", cancel: Copy.cancel))
            }
            .disabled(store.pending != nil)
          }
        }
      }
    }
  }
}

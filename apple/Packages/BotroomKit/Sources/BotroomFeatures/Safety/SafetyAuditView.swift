import BotroomCore
import BotroomDesign
import SwiftUI

struct SafetyAuditView: View {
  let center: SafetyCenter
  let nerd: Bool
  @State private var filter = AuditFilter()

  private var trust: TrustStore { center.trust }

  var body: some View {
    let entries = AuditEntry.all(ledger: trust.value, workspace: center.policy.value, vault: center.vault.value)
    let shown = filter.apply(entries)
    Form {
      Section {
        Picker("Audit kind", selection: $filter.kind) {
          Text("Everything").tag(AuditEntry.Kind?.none)
          ForEach(AuditEntry.Kind.allCases.filter { kind in entries.contains { $0.kind == kind } }, id: \.self) { Text($0.label).tag(AuditEntry.Kind?.some($0)) }
        }
        .accessibilityIdentifier("audit.kind")
        Picker("Audit bot", selection: $filter.botId) {
          Text("All bots").tag(String?.none)
          ForEach(AuditEntry.bots(entries), id: \.id) { Text($0.name).tag(String?.some($0.id)) }
        }
        .accessibilityIdentifier("audit.bot")
        Picker("Audit date", selection: $filter.window) {
          ForEach(AuditWindow.allCases, id: \.self) { Text($0.label).tag($0) }
        }
        .accessibilityIdentifier("audit.window")
      }
      .pickerStyle(.menu)
      Section {
        ForEach(shown) { entry in
          AuditRow(entry: entry, nerd: nerd, trust: trust)
        }
        if trust.value == nil || center.policy.value == nil || center.vault.value == nil {
          if trust.value == nil, let problem = trust.problem {
            SafetyProblem(message: problem, busy: trust.busy, identifier: "audit.trust") { Task { await trust.refresh() } }
          } else if center.policy.value == nil, let problem = center.policy.problem {
            SafetyProblem(message: problem, busy: center.policy.busy, identifier: "audit.policy") { Task { await center.policy.refresh() } }
          } else if center.vault.value == nil, let problem = center.vault.problem {
            SafetyProblem(message: problem, busy: center.vault.busy, identifier: "audit.vault") { Task { await center.vault.refresh() } }
          } else {
            ProgressView("Loading audit…")
          }
        } else if shown.isEmpty {
          SafetyRow(title: "Nothing matches these filters")
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Audit")
    .task { await center.policy.watch() }
    .task { await trust.watch() }
    .task { await center.vault.watch() }
  }
}

private struct AuditRow: View {
  let entry: AuditEntry
  let nerd: Bool
  let trust: TrustStore
  @State private var open = false

  private var hasMore: Bool { entry.exact != nil || entry.note != nil || (nerd && !entry.raw.isEmpty) }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .top, spacing: 12) {
        if hasMore {
          Button { open.toggle() } label: { line(chevron: true) }
            .buttonStyle(.plain)
            .accessibilityValue(open ? "Expanded" : "Collapsed")
        } else {
          line(chevron: false)
        }
        if let undo = entry.undoId {
          RowAction(words: trust.pending == .undo(undo) ? "Undoing…" : "Undo", label: "Undo \(entry.text)", identifier: "audit.undo.\(undo)") { Task { await trust.undo(undo) } }
            .disabled(!trust.canPress)
        }
      }
      if open {
        if let note = entry.note { Text(note).font(.footnote).foregroundStyle(Palette.muted) }
        if let exact = entry.exact { mono(exact) }
        if nerd { ForEach(entry.raw, id: \.self) { mono($0) } }
      }
      if let undo = entry.undoId, let problem = trust.problem(for: .standing(undo)) {
        SafetyProblem(message: problem, busy: trust.busy, identifier: "audit.problem") { Task { await trust.refresh() } }
      }
    }
    .padding(.vertical, 2)
  }

  private func line(chevron: Bool) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(entry.text).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
        if chevron { Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Palette.muted).accessibilityHidden(true) }
      }
      Text([SafetyDay.time(entry.at), entry.botName, entry.kind.label, entry.outcome].compactMap { $0 }.joined(separator: " · "))
        .font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
    }
    .multilineTextAlignment(.leading)
    .frame(maxWidth: .infinity, alignment: .leading)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }

  private func mono(_ text: String) -> some View {
    Text(text).font(Typography.mono).foregroundStyle(Palette.foreground).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
      .padding(8).frame(maxWidth: .infinity, alignment: .leading)
      .background(Palette.accent.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
  }
}

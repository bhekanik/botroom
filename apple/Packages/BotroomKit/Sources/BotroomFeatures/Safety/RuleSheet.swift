import BotroomCore
import BotroomDesign
import SwiftUI

struct RuleSheet: View {
  let store: PolicyStore
  let botId: String
  @State private var draft: RuleDraft
  @State private var ruleId: String?
  @State private var revision: Int
  @State private var saving = false
  @State private var result: Outcome?
  @State private var problem: String?
  @State private var edited = false
  @Environment(\.dismiss) private var dismiss

  private enum Outcome: Equatable { case saved(String), tested(RuleVerdict) }

  init(store: PolicyStore, rule: PolicyRule?, botId: String, revision: Int) {
    self.store = store
    self.botId = botId
    _draft = State(initialValue: RuleDraft(botId: botId, rule: rule))
    _ruleId = State(initialValue: rule?.id)
    _revision = State(initialValue: revision)
  }

  private var value: SafetyWorkspace? { store.value }
  private var policy: PolicySnapshot? { value?.policy }
  private var fields: [String] { policy?.action(draft.action)?.fields ?? [] }
  private var actions: [PolicyAction] { (policy?.catalog ?? []).filter { $0.name != "computer_run" || value?.owner == true } }
  private var busy: Bool { saving || store.testing }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          if botId.isEmpty {
            Picker("Applies to", selection: change(\.botId)) {
              Text("All bots").tag("")
              ForEach(value?.bots ?? []) { Text($0.name).tag($0.id) }
            }
            .accessibilityIdentifier("rule.bot")
          }
          Picker("What the bot does", selection: Binding(get: { draft.action }, set: { action in set { $0.pick(action) } })) {
            ForEach(actions) { Text($0.label).tag($0.name) }
          }
          .accessibilityIdentifier("rule.action")
          Picker("Then", selection: change(\.decision)) {
            ForEach(draft.decisions, id: \.self) { Text(RuleWords.decision($0)).tag($0) }
          }
          .accessibilityIdentifier("rule.decision")
        }
        .pickerStyle(.menu)
        if draft.runsCommands { command } else if !fields.isEmpty { place }
        if draft.action == "command" || draft.action == "native" {
          Section { Text("Standing Allow for commands and coding agents isn’t supported; those are granted per computer.").font(.footnote).foregroundStyle(Palette.muted) }
        }
        outcome
        Section {
          Button("New", action: fresh).accessibilityIdentifier("rule.new")
          if !draft.runsCommands { Button(store.testing ? "Testing…" : "Test", action: test).accessibilityIdentifier("rule.test") }
        }
        .disabled(busy)
      }
      .formStyle(.grouped)
      .navigationTitle(ruleId == nil ? "New rule" : "Edit rule")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(result == nil || edited ? Copy.cancel : Copy.done) { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "Saving…" : "Save rule", action: save).disabled(busy || !store.canPress).accessibilityIdentifier("rule.save")
        }
      }
    }
    .interactiveDismissDisabled(saving)
    #if os(macOS)
    .frame(width: 520, height: 560)
    #endif
    .onDisappear { store.abandon(.rule(ruleId)) }
  }

  @ViewBuilder private var command: some View {
    Section {
      Picker("Match by", selection: change(\.pattern)) { ForEach(RuleDraft.Pattern.allCases, id: \.self) { Text($0.label).tag($0) } }
        .pickerStyle(.menu)
        .accessibilityIdentifier("rule.pattern")
      entry(draft.pattern.label, \.match, draft.pattern.placeholder, limit: 500, "rule.match")
    } footer: {
      ModelsFootnote(lines: [.init(text: draft.pattern.help)])
    }
  }

  @ViewBuilder private var place: some View {
    Section {
      if fields.contains("workspaceId") { entry("Folder", \.workspaceId, "household", limit: 160, "rule.workspace") }
      if fields.contains("path") {
        entry("File path", \.path, "docs/report.txt", limit: 1000, "rule.path")
        Picker("Match", selection: change(\.pathMatch)) { ForEach(RuleDraft.PathMatch.allCases, id: \.self) { Text($0.label).tag($0) } }
          .pickerStyle(.menu)
          .accessibilityIdentifier("rule.pathMatch")
      }
      if fields.contains("resource") { entry("Only this name", \.resource, "timezone", limit: 160, "rule.resource") }
    } footer: {
      ModelsFootnote(lines: notes.map { .init(text: $0) })
    }
  }

  private var notes: [String] {
    var notes: [String] = []
    if fields.contains("workspaceId") { notes.append("Folder: the exact folder name on the computer.") }
    if fields.contains("path") { notes.append("File path: relative to the folder. File rules need a folder and a path.") }
    if fields.contains("resource") {
      notes.append("Optional. Narrows the rule to one named thing, for example “timezone” for a preference or “codex” for a coding agent. Leave it empty to cover every one.")
    }
    return notes
  }

  private func entry(_ label: String, _ path: WritableKeyPath<RuleDraft, String>, _ placeholder: String, limit: Int, _ identifier: String) -> some View {
    SafetyField(label: label, text: Binding(get: { draft[keyPath: path] }, set: { text in set { $0[keyPath: path] = ReplyText.prefix(text, limit) } }),
                placeholder: placeholder, mono: path == \.match, identifier: identifier)
  }

  @ViewBuilder private var outcome: some View {
    if let problem {
      Section {
        Text(problem).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("rule.problem")
        if !store.canChange, !busy { Button("Check again") { Task { await store.refresh() } }.accessibilityIdentifier("rule.retry") }
      }
    }
    if let result {
      Section {
        switch result {
        case .saved(let words): Text(words).accessibilityIdentifier("rule.result")
        case .tested(let verdict):
          Text(verdict.words).accessibilityIdentifier("rule.result")
          Text("This checks saved rules, not this unsaved form.").font(.footnote).foregroundStyle(Palette.muted)
          DisclosureGroup("Technical details") { Text(verdict.detail).font(Typography.mono).textSelection(.enabled) }
        }
      }
    }
  }

  private func set(_ edit: (inout RuleDraft) -> Void) {
    var next = draft
    edit(&next)
    guard next != draft else { return }
    draft = next
    result = nil
    problem = nil
    edited = true
  }

  private func change<Field: Equatable>(_ path: WritableKeyPath<RuleDraft, Field>) -> Binding<Field> {
    Binding(get: { draft[keyPath: path] }, set: { field in set { $0[keyPath: path] = field } })
  }

  private func save() {
    if let words = draft.problem(fields) { problem = words; return }
    saving = true
    problem = nil
    result = nil
    Task {
      let outcome = await store.set(.save(draft, id: ruleId, fields: fields), revision: revision)
      saving = false
      switch outcome {
      case .done:
        edited = false
        result = .saved(draft.runsCommands ? "Rule saved." : "Rule saved. Test it to see the decision bots get now.")
        revision = store.savedRevision ?? policy?.revision ?? revision
        ruleId = ruleId ?? store.savedRuleId
      case .refused(let words): problem = words
      case .dropped: break
      }
    }
  }

  private func test() {
    problem = nil
    result = nil
    Task {
      switch await store.test(draft, fields: fields) {
      case .success(let verdict): result = .tested(verdict)
      case .failure(let failure): problem = failure.words
      }
    }
  }

  private func fresh() {
    ruleId = nil
    revision = policy?.revision ?? revision
    draft = RuleDraft(botId: botId)
    result = nil
    problem = nil
    edited = false
  }
}

import BotroomCore
import BotroomDesign
import SwiftUI

struct UsageBudgets: View {
  let book: UsageBook
  let settings: UsageStore
  let room: RoomStore
  @Binding var editor: UsageEditor?
  @State private var removing: UsageReport.FixedCost?

  private var report: UsageReport { book.report }

  var body: some View {
    Section {
      UsageBudgetRow(budget: report.overallBudget, settings: settings, editor: $editor)
    } header: {
      Text("Overall monthly limit")
    } footer: {
      ModelsFootnote(lines: [.init(text: "Every pay-per-use service together, on top of each one’s own limit. Paid work stops when either has no room. Subscriptions and fixed costs don’t count.")])
    }
    Section {
      ForEach(report.budgets) { UsageBudgetRow(budget: $0, settings: settings, editor: $editor) }
      if report.budgets.isEmpty {
        VStack(alignment: .leading, spacing: 2) {
          Text("Nothing pay-per-use is set up").foregroundStyle(Palette.muted)
          Text("Add an OpenRouter key in Models, and limits appear here.").font(.footnote).foregroundStyle(Palette.muted)
        }
        SettingsPageLink("Open Models") { ModelsSettingsView(room: room) }
          .accessibilityIdentifier("settings.usage.models")
      }
    } header: {
      Text("Limits per service")
    } footer: {
      if !report.budgets.isEmpty {
        ModelsFootnote(lines: [.init(text: "Over 80% shows a warning; at 100% new paid work stops before it starts. Subscriptions are never limited here.")])
      }
    }
    if report.owner {
      Section {
        ForEach(report.fixed) { fixed($0) }
        if report.fixed.isEmpty {
          VStack(alignment: .leading, spacing: 2) {
            Text("No fixed costs").foregroundStyle(Palette.muted)
            Text("A server, a domain or anything else you pay monthly.").font(.footnote).foregroundStyle(Palette.muted)
          }
        }
        Button { editor = .fixed } label: { Label("Add", systemImage: "plus") }
          .disabled(!settings.canChange)
          .accessibilityLabel("Add a fixed cost")
          .accessibilityIdentifier("settings.usage.addFixed")
      } header: {
        Text("Fixed costs")
      } footer: {
        ModelsFootnote(lines: [.init(text: "Counted from the day you add it, spread evenly over each day of the month. Only you see these.")])
      }
      .alert("Stop counting \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { cost in
        Button("Keep it", role: .cancel) {}
        Button("Stop counting", role: .destructive) { Task { await settings.set(.removeFixed(id: cost.id)) } }
      } message: { _ in
        Text("It stops from today. The days it already ran stay in past months.")
      }
    }
  }

  @ViewBuilder private func fixed(_ cost: UsageReport.FixedCost) -> some View {
    HStack {
      VStack(alignment: .leading, spacing: 2) {
        Text(cost.name)
        Text("\(UsageWords.money(cost.monthlyMicros)) a month").font(.footnote).monospacedDigit().foregroundStyle(Palette.muted)
      }
      .accessibilityElement(children: .combine)
      Spacer()
      Button("Remove", role: .destructive) { removing = cost }
        .buttonStyle(.borderless)
        .foregroundStyle(settings.canChange ? Palette.destructive : Palette.muted)
        .disabled(!settings.canChange)
        .accessibilityLabel("Remove \(cost.name)")
    }
    if let error = settings.error(for: .fixed(cost.id)) { UsageProblem(message: error, settings: settings) }
  }
}

private struct UsageBudgetRow: View {
  let budget: UsageReport.Budget
  let settings: UsageStore
  @Binding var editor: UsageEditor?
  @State private var removing = false
  @Environment(\.dynamicTypeSize) private var size

  private var layout: AnyLayout { size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12)) : AnyLayout(HStackLayout(spacing: 16)) }
  private var label: String { UsageLimit.label(budget.source) }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 8) {
          Text(label)
          UsageLimitBadge(state: budget.state)
        }
        Text(UsageLimit.help(budget)).font(.footnote).monospacedDigit().foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("settings.usage.budget.\(budget.source)")
      if let cap = budget.capMicros { UsageMeter(spent: budget.spentMicros, cap: cap, state: budget.state, label: "\(label) this month") }
      layout {
        Button(budget.capMicros == nil ? "Set limit" : "Change") { editor = .limit(source: budget.source, capMicros: budget.capMicros) }
          .accessibilityLabel(budget.capMicros == nil ? "Set limit for \(label)" : "Change the limit for \(label)")
          .accessibilityIdentifier("settings.usage.set.\(budget.source)")
        if budget.capMicros != nil {
          Button("Remove") { removing = true }
            .accessibilityLabel("Remove the limit for \(label)")
            .accessibilityIdentifier("settings.usage.remove.\(budget.source)")
        }
        if !size.isAccessibilitySize { Spacer() }
        if settings.pending?.target == .budget(budget.source) { Text("Saving…").foregroundStyle(Palette.muted) }
      }
      .font(.subheadline)
      .buttonStyle(.borderless)
      .foregroundStyle(settings.canChange ? Palette.primary : Palette.muted)
      .disabled(!settings.canChange)
    }
    .padding(.vertical, 2)
    .alert(UsageLimit.removeTitle(budget.source), isPresented: $removing) {
      Button("Keep limit", role: .cancel) {}
      Button("Remove limit", role: .destructive) { Task { await settings.set(.budget(source: budget.source, monthlyUsd: nil)) } }
    } message: {
      Text(UsageLimit.removeMessage(budget.source, capMicros: budget.capMicros ?? 0))
    }
    if let error = settings.error(for: .budget(budget.source)) { UsageProblem(message: error, settings: settings) }
  }
}

enum UsageEditor: Identifiable {
  case limit(source: String, capMicros: Double?), fixed
  var id: String { if case .limit(let source, _) = self { source } else { "fixed-cost" } }
  var target: UsageTarget { if case .limit(let source, _) = self { .budget(source) } else { .addFixed } }
}

struct UsageEditorSheet: View {
  let editor: UsageEditor
  let settings: UsageStore
  @State private var name = ""
  @State private var amount: String
  @State private var problem: String?
  @FocusState private var focus: Field?
  @Environment(\.dismiss) private var dismiss
  private enum Field { case name, amount }

  init(editor: UsageEditor, settings: UsageStore) {
    self.editor = editor
    self.settings = settings
    if case .limit(_, let cap) = editor { _amount = State(initialValue: UsageLimit.amount(cap)) } else { _amount = State(initialValue: "") }
  }

  private var isFixed: Bool { if case .fixed = editor { true } else { false } }
  private var saving: Bool { settings.pending?.target == editor.target }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          if isFixed {
            field("Name", text: $name, prompt: "Server", id: "settings.usage.fixedName").focused($focus, equals: .name)
          }
          field(amountLabel, text: $amount, prompt: isFixed ? "12.00" : "20.00", id: "settings.usage.amount")
            .focused($focus, equals: .amount)
            #if os(iOS)
            .keyboardType(.decimalPad)
            #endif
        } footer: {
          if let problem { ModelsFootnote(lines: [.init(text: problem, problem: true)]).accessibilityIdentifier("settings.usage.invalid") }
        }
        .disabled(saving)
        if let error = settings.error(for: editor.target) { Section { UsageProblem(message: error, settings: settings) } }
      }
      .formStyle(.grouped)
      .navigationTitle(title)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .confirmationAction) {
          Button(confirm, action: save)
            .disabled(!settings.canChange || (!isFixed && amount.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            .accessibilityIdentifier("settings.usage.save")
        }
      }
    }
    .interactiveDismissDisabled(saving)
    #if os(macOS)
    .frame(width: 400, height: isFixed ? 250 : 200)
    #else
    .presentationDetents([.medium, .large])
    .presentationBackground(Palette.background)
    #endif
    .onAppear { focus = isFixed ? .name : .amount }
    .onChange(of: amount) { problem = nil }
    .onChange(of: name) { _, next in
      problem = nil
      let fitted = ReplyText.prefix(next, 60)
      if fitted != next { name = fitted }
    }
  }

  private var title: String { if case .limit(let source, _) = editor { UsageLimit.label(source) } else { "Fixed cost" } }
  private var amountLabel: String { if case .limit(let source, _) = editor { UsageLimit.fieldLabel(source) } else { "Each month (USD)" } }
  private var confirm: String { isFixed ? (saving ? "Adding…" : "Add cost") : (saving ? "Saving…" : "Save") }

  private func field(_ label: String, text: Binding<String>, prompt: String, id: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(.footnote).foregroundStyle(Palette.muted).accessibilityHidden(true)
      TextField(label, text: text, prompt: Text(prompt).foregroundStyle(Palette.muted.opacity(0.7)))
        .labelsHidden()
        .autocorrectionDisabled()
        .multilineTextAlignment(.leading)
        .onSubmit(save)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
  }

  private func save() {
    guard settings.canChange else { return }
    let change: UsageChange
    if case .limit(let source, _) = editor {
      switch UsageLimit.parse(amount) {
      case .usd(let usd): change = .budget(source: source, monthlyUsd: usd)
      case .problem(let words): fail(words); return
      }
    } else {
      switch UsageLimit.parseFixed(name: name, amount: amount) {
      case .cost(let name, let usd): change = .addFixed(name: name, monthlyUsd: usd)
      case .problem(let words): fail(words); return
      }
    }
    problem = nil
    Task { if await settings.set(change) { dismiss() } }
  }

  private func fail(_ words: String) {
    problem = words
    AccessibilityNotification.Announcement(words).post()
  }
}

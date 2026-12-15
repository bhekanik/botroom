import BotroomCore
import BotroomDesign
import SwiftUI

struct PlanBodyView: View {
  let plan: PlanAsk
  let zone: TimeZone
  @Binding var choice: GoalChoice?
  let busy: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if plan.marked {
        PlanRow(symbol: "info.circle") { Text(plan.late).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true) }
          .accessibilityIdentifier("card.plan.late")
      }
      if let goal = plan.goal, !goal.doneWhen.isEmpty {
        PlanRow(symbol: "flag") { Text(goal.doneWords).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true) }
      }
      if plan.goal != nil, !plan.lines.isEmpty {
        Text("It needs these from you").font(Typography.meta.weight(.medium)).foregroundStyle(Palette.foreground)
      }
      if !plan.lines.isEmpty { lines }
      if plan.goal != nil { terms }
      VStack(alignment: .leading, spacing: 2) {
        if !plan.lines.isEmpty { Text("Private data") }
        Text(plan.footer).fixedSize(horizontal: false, vertical: true)
      }
      .font(Typography.meta).foregroundStyle(Palette.muted)
    }
    .disabled(busy)
  }

  private var lines: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(plan.lines.enumerated()), id: \.offset) { index, line in
        if index > 0 { Divider().overlay(Palette.border) }
        PlanRow(symbol: line.sink == .send ? "envelope" : "globe") {
          VStack(alignment: .leading, spacing: 2) {
            Text(line.words).font(Typography.name).foregroundStyle(Palette.foreground)
            Text(line.originWords(plan.bot.name)).font(Typography.meta).foregroundStyle(line.origin == .named ? Palette.muted : Palette.foreground)
            if let limit = line.limit { Text(limit).font(Typography.caption).foregroundStyle(Palette.muted) }
            if let address = line.address {
              Text("Reads exactly this address, query included").font(Typography.caption).foregroundStyle(Palette.muted)
              Text(address).font(Typography.mono).foregroundStyle(Palette.muted).textSelection(.enabled)
            }
          }
          .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 10)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("card.plan.line.\(index)")
      }
    }
  }

  @ViewBuilder private var terms: some View {
    if let chosen = choice {
      Divider().overlay(Palette.border)
      GoalTermRow(symbol: "calendar", label: "Until", identifier: "until", value: GoalPlan.end(inDays: chosen.endsInDays, zone: zone), chosen: chosen.endsInDays,
                  options: GoalChoice.dayChoices.map { ($0, GoalPlan.end(inDays: $0, zone: zone)) }) { choice?.endsInDays = $0 }
      Divider().overlay(Palette.border)
      GoalTermRow(symbol: "dollarsign.circle", label: "Spend up to", identifier: "spend", value: GoalPlan.dollars(chosen.spendLimitMicros), chosen: chosen.spendLimitMicros,
                  options: GoalChoice.spendChoices.map { ($0, GoalPlan.dollars($0)) }) { choice?.spendLimitMicros = $0 }
      Divider().overlay(Palette.border)
      PlanRow(symbol: "desktopcomputer") { Text(plan.never).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    }
  }
}

private struct PlanRow<Content: View>: View {
  let symbol: String
  @ViewBuilder var content: () -> Content

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Palette.muted).frame(width: 20).accessibilityHidden(true)
      content().frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

private struct GoalTermRow: View {
  let symbol: String
  let label: String
  let identifier: String
  let value: String
  let chosen: Int
  let options: [(Int, String)]
  let pick: (Int) -> Void
  @State private var open = false

  var body: some View {
    PlanRow(symbol: symbol) {
      VStack(alignment: .leading, spacing: 0) {
        Button { open.toggle() } label: {
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(Text(label).foregroundStyle(Palette.muted)) \(Text(value).fontWeight(.medium))").font(Typography.meta).foregroundStyle(Palette.foreground)
              .frame(maxWidth: .infinity, alignment: .leading)
            Text(open ? "Done" : "Change").font(Typography.meta).foregroundStyle(Palette.muted).underline()
          }
          .frame(minHeight: CardLayout.isPhone ? 44 : 28)
          .fixedSize(horizontal: false, vertical: true)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityValue(value)
        .accessibilityHint("Change")
        .accessibilityIdentifier("card.goal.\(identifier)")
        if open {
          ForEach(options, id: \.0) { option in
            ChoiceRow(words: option.1, chosen: option.0 == chosen, identifier: "card.goal.\(identifier).\(option.0)") {
              pick(option.0)
              open = false
            }
          }
        }
      }
    }
  }
}

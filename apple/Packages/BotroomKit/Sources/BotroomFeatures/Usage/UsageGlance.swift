import BotroomCore
import BotroomDesign
import SwiftUI

struct UsageGlance: View {
  let report: UsageReport

  var body: some View {
    let planTokens = report.plans.reduce(0) { $0 + $1.tokens }
    let plans = report.plans.filter { $0.tokens > 0 || $0.unreported > 0 }
    let cloud = seconds("cloud_computer"), local = seconds("worker_computer")
    Section {
      UsageTile(label: "Spent", value: UsageWords.money(report.totals.moneyMicros), id: "spent") {
        UsageDelta(current: report.totals.moneyMicros, previous: report.previous.moneyMicros, report: report)
        limit
      }
      UsageTile(label: "Subscription usage", value: "\(UsageWords.tokens(planTokens)) tokens", id: "subscription") {
        UsageDelta(current: planTokens, previous: report.plans.reduce(0) { $0 + $1.previousTokens }, report: report)
        ForEach(plans) { plan in
          UsageTileLine(label: plan.label, value: plan.tokens > 0 ? UsageWords.tokens(plan.tokens) : "Not reported")
        }
      }
      UsageTile(label: "Bot computer time", value: UsageWords.duration(report.totals.computerSeconds), id: "computer") {
        UsageDelta(current: report.totals.computerSeconds, previous: report.previous.computerSeconds, report: report)
        if cloud > 0 { UsageTileLine(label: "Cloud", value: UsageWords.duration(cloud)) }
        if local > 0 { UsageTileLine(label: "Your computers", value: "\(UsageWords.duration(local)) free") }
      }
    } header: {
      Text(report.isCurrent ? "This month at a glance" : "\(UsageWords.month(report.month)) at a glance")
    } footer: {
      VStack(alignment: .leading, spacing: 4) {
        if let note = UsageWords.unreported(report.plans) { ModelsFootnote(lines: [.init(text: note)]) }
        UsageWorkspaceLine(report: report)
      }
    }
  }

  @ViewBuilder private var limit: some View {
    let capped = report.budgets.filter { $0.capMicros != nil }
    let overall = report.overall.capMicros != nil
    let cap = report.overall.capMicros ?? capped.reduce(0) { $0 + ($1.capMicros ?? 0) }
    let spent = overall ? report.overall.spentMicros : capped.reduce(0) { $0 + $1.spentMicros }
    let state: UsageReport.LimitState = overall ? report.overall.state
      : capped.contains { $0.state == .reached } ? .reached : capped.contains { $0.state == .warning } ? .warning : .ok
    if report.isCurrent, cap > 0 {
      VStack(alignment: .leading, spacing: 4) {
        UsageMeter(spent: spent, cap: cap, state: state, label: overall ? "Spent against your overall monthly limit" : "Spent against your monthly limits")
        HStack {
          Text("\(overall ? "Overall limit" : "Limits") \(UsageWords.money(cap))").font(.footnote).monospacedDigit().foregroundStyle(Palette.muted)
          Spacer()
          UsageLimitBadge(state: state)
        }
      }
      .padding(.top, 4)
    }
  }

  private func seconds(_ source: String) -> Double { report.daily.reduce(0) { $0 + ($1.seconds[source] ?? 0) } }
}

private struct UsageTile<Content: View>: View {
  let label: String
  let value: String
  let id: String
  @ViewBuilder let content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      VStack(alignment: .leading, spacing: 2) {
        Text(label).font(.subheadline).foregroundStyle(Palette.muted)
        Text(value).font(Typography.display).monospacedDigit()
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("settings.usage.\(id)")
      content
    }
    .padding(.vertical, 2)
  }
}

private struct UsageTileLine: View {
  let label: String
  let value: String

  var body: some View {
    HStack(alignment: .firstTextBaseline) {
      Text(label).foregroundStyle(Palette.muted)
      Spacer()
      Text(value).monospacedDigit()
    }
    .font(.footnote)
    .accessibilityElement(children: .combine)
  }
}

private struct UsageDelta: View {
  let current: Double
  let previous: Double
  let report: UsageReport

  var body: some View {
    Group {
      if let change = UsageWords.delta(current, previous) {
        HStack(spacing: 4) {
          if change.direction == .up { Image(systemName: "arrow.up").imageScale(.small).accessibilityLabel("Up") }
          if change.direction == .down { Image(systemName: "arrow.down").imageScale(.small).accessibilityLabel("Down") }
          Text("\(Text(change.label).foregroundStyle(Palette.foreground)) \(change.direction == .new ? "since last month" : UsageWords.compared(report))")
            .monospacedDigit()
        }
        .accessibilityElement(children: .combine)
      } else {
        Text("Nothing last month either")
      }
    }
    .font(.footnote)
    .foregroundStyle(Palette.muted)
  }
}

struct UsageMeter: View {
  let spent: Double
  let cap: Double
  let state: UsageReport.LimitState
  let label: String

  var body: some View {
    let fill = UsageColors.meter(state)
    GeometryReader { box in
      Capsule().fill(state == .ok ? Palette.foreground.opacity(0.1) : fill.opacity(0.25))
        .overlay(alignment: .leading) { Capsule().fill(fill).frame(width: box.size.width * (cap > 0 ? min(1, max(0, spent / cap)) : 0)) }
        .clipShape(Capsule())
    }
    .frame(height: 4)
    .accessibilityElement()
    .accessibilityLabel(label)
    .accessibilityValue("\(UsageWords.money(spent)) of \(UsageWords.money(cap))")
  }
}

struct UsageLimitBadge: View {
  let state: UsageReport.LimitState

  var body: some View {
    if state != .ok {
      HStack(spacing: 4) {
        Image(systemName: state == .reached ? "xmark.octagon" : "exclamationmark.circle")
          .foregroundStyle(state == .reached ? Palette.destructive : UsageColors.warningMark)
          .accessibilityHidden(true)
        Text(state == .reached ? "Limit reached" : "Over 80%").foregroundStyle(state == .reached ? Palette.destructive : Palette.foreground)
      }
      .font(.footnote)
      .accessibilityElement(children: .combine)
    }
  }
}

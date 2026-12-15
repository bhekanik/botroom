import BotroomCore
import BotroomDesign
import SwiftUI

struct UsageDayByDay: View {
  let report: UsageReport
  @State var table = false
  @State private var view = UsageView.money
  @State private var selected: String?
  @Environment(\.dynamicTypeSize) private var size

  private var asList: Bool { table || size.isAccessibilitySize }

  var body: some View {
    Section("Day by day") {
      Picker("Show", selection: $view) {
        ForEach(UsageView.allCases) { Text($0.title).tag($0) }
      }
      .pickerStyle(.segmented)
      .labelsHidden()
      .accessibilityIdentifier("settings.usage.view")
      VStack(alignment: .leading, spacing: 12) {
        if !asList { UsageChartCaption(report: report, view: view, selected: selected) }
        UsageLegend(report: report, view: view, selected: asList ? nil : selected)
        if asList { UsageDailyList(report: report, view: view) } else { UsageChart(report: report, view: view, selected: $selected) }
      }
      .padding(.vertical, 4)
      if !size.isAccessibilitySize {
        Button { table.toggle() } label: {
          Label(table ? "Show as chart" : "Show as table", systemImage: table ? "chart.bar" : "list.bullet")
        }
        .accessibilityIdentifier("settings.usage.table")
      }
    }
    .onChange(of: view) { selected = nil }
    .onChange(of: report.month) { selected = nil }
  }
}

private struct UsageChartCaption: View {
  let report: UsageReport
  let view: UsageView
  let selected: String?

  var body: some View {
    let day = report.daily.first { $0.day == selected }
    HStack(alignment: .firstTextBaseline) {
      Text(day.map { UsageWords.day($0.day) } ?? UsageWords.month(report.month)).foregroundStyle(Palette.muted)
      Spacer()
      Text(UsageWords.value(day?.total(view) ?? report.daily.reduce(0) { $0 + $1.total(view) }, view)).monospacedDigit().fontWeight(.medium)
    }
    .font(.subheadline)
    .accessibilityHidden(true)
  }
}

private struct UsageLegend: View {
  let report: UsageReport
  let view: UsageView
  let selected: String?

  var body: some View {
    let day = report.daily.first { $0.day == selected }
    VStack(alignment: .leading, spacing: 4) {
      ForEach(report.totals(view), id: \.source) { item in
        HStack(spacing: 6) {
          RoundedRectangle(cornerRadius: 3).fill(UsageColors.source(item.source)).frame(width: 10, height: 10).accessibilityHidden(true)
          Text(item.source.label).foregroundStyle(Palette.muted)
          Spacer()
          Text(UsageWords.value(day.map { day in day.values(view).first { $0.source == item.source }?.value ?? 0 } ?? item.total, view)).monospacedDigit()
        }
        .accessibilityElement(children: .combine)
      }
    }
    .font(.subheadline)
  }
}

private struct UsageDailyList: View {
  let report: UsageReport
  let view: UsageView

  var body: some View {
    let days = report.daily.filter { $0.total(view) > 0 }.reversed()
    let most = days.map { $0.total(view) }.max() ?? 0
    VStack(alignment: .leading, spacing: 14) {
      if days.isEmpty {
        Text(UsageWords.nothing(report, view)).font(.subheadline).foregroundStyle(Palette.muted).frame(maxWidth: .infinity).padding(.vertical, 20)
      }
      ForEach(Array(days)) { day in
        VStack(alignment: .leading, spacing: 4) {
          HStack(alignment: .firstTextBaseline) {
            Text(UsageWords.day(day.day))
            Spacer()
            Text(UsageWords.value(day.total(view), view)).monospacedDigit().fontWeight(.medium)
          }
          .font(.subheadline)
          .fixedSize(horizontal: false, vertical: true)
          UsageDayBar(parts: day.parts(view), share: most > 0 ? day.total(view) / most : 0)
          Text(day.parts(view).map { "\($0.source.label) \(UsageWords.value($0.value, view))" }.joined(separator: " · "))
            .font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Each day in \(UsageWords.month(report.month))")
    .accessibilityIdentifier("settings.usage.daily")
  }
}

private struct UsageDayBar: View {
  let parts: [(source: UsageSource, value: Double)]
  let share: Double

  var body: some View {
    let total = parts.reduce(0) { $0 + $1.value }
    GeometryReader { box in
      let width = max(0, box.size.width * share - CGFloat(max(0, parts.count - 1)) * 2)
      HStack(spacing: 2) {
        ForEach(parts, id: \.source) { part in
          Capsule().fill(UsageColors.source(part.source)).frame(width: max(4, width * (total > 0 ? part.value / total : 0)))
        }
      }
    }
    .frame(height: 6)
    .accessibilityHidden(true)
  }
}

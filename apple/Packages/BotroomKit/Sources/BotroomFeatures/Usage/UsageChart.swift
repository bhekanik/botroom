import Accessibility
import BotroomCore
import BotroomDesign
import Charts
import SwiftUI

struct UsageChart: View {
  let report: UsageReport
  let view: UsageView
  @Binding var selected: String?
  @FocusState private var focused: Bool

  private var days: [UsageReport.Day] { report.daily }
  private var lastIndex: Int { max(0, report.today.flatMap { today in days.firstIndex { $0.day == today } } ?? days.count - 1) }
  private var empty: Bool { days.allSatisfy { $0.total(view) == 0 } }
  private var summary: String { UsageWords.summary(report, view) }

  var body: some View {
    let top = UsageWords.niceMax(days.map { $0.total(view) }.max() ?? 0)
    Chart {
      ForEach(days) { day in
        ForEach(day.parts(view), id: \.source) { part in
          BarMark(x: .value("Day", day.day), y: .value(view.title, part.value), width: .ratio(0.62))
            .foregroundStyle(UsageColors.source(part.source))
            .opacity(selected == nil || selected == day.day ? 1 : 0.4)
        }
      }
    }
    .chartLegend(.hidden)
    .chartXScale(domain: days.map(\.day))
    .chartYScale(domain: 0...top)
    .chartYAxis {
      AxisMarks(position: .leading, values: [0, top / 2, top]) { mark in
        AxisGridLine(stroke: StrokeStyle(lineWidth: 1)).foregroundStyle(Palette.foreground.opacity(mark.index == 0 ? 0.22 : 0.09))
        AxisValueLabel { if let value = mark.as(Double.self) { Text(UsageWords.tick(value, view)).font(.caption2).monospacedDigit().foregroundStyle(Palette.muted) } }
      }
    }
    .chartXAxis {
      AxisMarks(values: labelled) { mark in
        AxisValueLabel {
          if let day = mark.as(String.self), labelled.contains(day) {
            Text(day.suffix(2).drop { $0 == "0" }).fixedSize().font(.caption2).monospacedDigit().foregroundStyle(day == report.today ? Palette.foreground : Palette.muted)
          }
        }
      }
    }
    .chartXSelection(value: Binding(get: { selected }, set: { next in selected = next.flatMap(selectable) }))
    .chartOverlay { _ in
      if empty { Text(UsageWords.nothing(report, view)).font(.subheadline).foregroundStyle(Palette.muted).allowsHitTesting(false) }
    }
    .frame(height: 200)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(summary)
    .accessibilityValue(selectedDay.map { "\(UsageWords.day($0.day)): \(UsageWords.describe($0, view))" } ?? "")
    .accessibilityAdjustableAction { direction in step(direction == .increment ? 1 : -1) }
    .accessibilityChartDescriptor(UsageChartDescriptor(report: report, view: view))
    .accessibilityIdentifier("settings.usage.chart")
    #if os(macOS)
    .focusable(!empty)
    .focused($focused)
    .onKeyPress(keys: [.leftArrow, .rightArrow, .home, .end, .escape]) { press in key(press.key) }
    .onChange(of: focused) { _, on in if !on { selected = nil } }
    #endif
  }

  private var selectedDay: UsageReport.Day? { days.first { $0.day == selected } }

  private var labelled: [String] {
    var values = [0, 7, 14, 21, 28].filter { $0 < days.count }.map { days[$0].day }
    if let today = report.today, !values.contains(today), let index = days.firstIndex(where: { $0.day == today }),
       values.allSatisfy({ day in abs((days.firstIndex { $0.day == day } ?? 0) - index) > 1 }) { values.append(today) }
    return values
  }

  private func selectable(_ day: String) -> String? {
    guard !empty, let index = days.firstIndex(where: { $0.day == day }), index <= lastIndex else { return nil }
    return day
  }

  private func step(_ offset: Int) {
    guard !empty else { return }
    guard let selected, let index = days.firstIndex(where: { $0.day == selected }) else { self.selected = days[lastIndex].day; return }
    self.selected = days[min(lastIndex, max(0, index + offset))].day
  }

  private func key(_ key: KeyEquivalent) -> KeyPress.Result {
    guard !empty else { return .ignored }
    switch key {
    case .leftArrow: step(-1)
    case .rightArrow: step(1)
    case .home: selected = days[0].day
    case .end: selected = days[lastIndex].day
    case .escape where selected != nil: selected = nil
    default: return .ignored
    }
    return .handled
  }
}

private struct UsageChartDescriptor: AXChartDescriptorRepresentable {
  let report: UsageReport
  let view: UsageView

  func makeChartDescriptor() -> AXChartDescriptor {
    let days = report.daily, view = view
    let top = UsageWords.niceMax(days.map { $0.total(view) }.max() ?? 0)
    let x = AXCategoricalDataAxisDescriptor(title: "Day", categoryOrder: days.map { UsageWords.day($0.day) })
    let y = AXNumericDataAxisDescriptor(title: view.title, range: 0...top, gridlinePositions: []) { UsageWords.value($0, view) }
    let points = days.map { AXDataPoint(x: UsageWords.day($0.day), y: $0.total(view), additionalValues: [], label: UsageWords.describe($0, view)) }
    return AXChartDescriptor(title: "\(view.title) per day", summary: UsageWords.summary(report, view), xAxis: x, yAxis: y, additionalAxes: [],
                             series: [AXDataSeriesDescriptor(name: view.title, isContinuous: false, dataPoints: points)])
  }
}

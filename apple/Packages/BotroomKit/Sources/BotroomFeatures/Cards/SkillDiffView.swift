import BotroomCore
import BotroomDesign
import SwiftUI

struct SkillDiffView: View {
  let diff: SkillDiff
  @ScaledMetric private var whatWidth: CGFloat = 72
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    if diff.isEmpty {
      Text("Nothing differs from your saved skill.").font(Typography.meta).foregroundStyle(Palette.muted)
    } else {
      VStack(alignment: .leading, spacing: 12) {
        ForEach(diff.sections) { section in
          SkillSection(label: section.label) { SkillDiffLines(lines: section.lines) }
        }
        if !diff.files.isEmpty {
          SkillSection(label: "Support files that change") {
            ForEach(diff.files) { file in
              fileLayout {
                Text(file.what).font(Typography.meta).foregroundStyle(Palette.muted).frame(width: whatWidth, alignment: .leading)
                Text(file.path).font(Typography.mono).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
              }
              .accessibilityElement(children: .combine)
            }
          }
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityLabel("What changes")
      .accessibilityIdentifier("card.skill.diff")
    }
  }

  private var fileLayout: AnyLayout {
    typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
  }
}

private struct SkillDiffLines: View {
  let lines: [SkillDiff.Line]
  @ScaledMetric private var limit = CardLayout.skillMaxHeight
  @ScaledMetric private var markWidth: CGFloat = 12
  private static let measuredLines = 40

  var body: some View {
    Group {
      if lines.count > Self.measuredLines {
        ScrollView { LazyVStack(alignment: .leading, spacing: 0) { rows } }.modifier(MoreBelowFade()).frame(height: limit).scrollIndicatorsFlash(onAppear: true)
      } else {
        MeasuredScroll(limit: limit, fades: true) { VStack(alignment: .leading, spacing: 0) { rows } }
      }
    }
    .padding(.vertical, 8)
    .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
    .clipShape(RoundedRectangle(cornerRadius: 10))
    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border, lineWidth: 1))
  }

  private var rows: some View {
    ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Text(mark(line.change)).frame(width: markWidth, alignment: .leading)
        Text(line.text.isEmpty ? " " : line.text).strikethrough(line.change == .removed).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
      }
      .font(Typography.mono)
      .foregroundStyle(line.change == .added ? Palette.foreground : Palette.muted)
      .padding(.horizontal, 12).padding(.vertical, 2)
      .background { if line.change == .added { Rectangle().fill(Palette.accent) } }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("\(line.change.rawValue): \(line.text)")
    }
  }

  private func mark(_ change: SkillDiff.Change) -> String {
    switch change {
    case .added: "+"
    case .removed: "−"
    case .unchanged: " "
    }
  }
}

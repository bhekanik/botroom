import SwiftUI

// MARK: - Overview
//
// Table uses a two-pass layout system. The first pass renders cells which emit their bounds via
// preferences. The second pass collects all cell bounds, transforms them from anchor coordinates
// to geometry coordinates, and builds a `TableLayout` that the style uses to render overlays
// (such as grid lines) and backgrounds with precise cell positions.

extension StructuredText {
  struct Table: View {
    @Environment(\.tableStyle) private var tableStyle

    private let intent: PresentationIntent.IntentType?
    private let content: AttributedSubstring
    private let columns: [PresentationIntent.TableColumn]

    init(
      intent: PresentationIntent.IntentType?,
      content: AttributedSubstring,
      columns: [PresentationIntent.TableColumn]
    ) {
      self.intent = intent
      self.content = content
      self.columns = columns
    }

    var body: some View {
      let configuration = TableStyleConfiguration(
        label: .init(label),
        indentationLevel: indentationLevel
      )
      let resolvedStyle = tableStyle.resolve(configuration: configuration)

      AnyView(resolvedStyle)
    }

    @ViewBuilder
    private var label: some View {
      TableSpacingReader { spacing in
        let rowRuns = content.blockRuns(parent: intent)

        Grid(horizontalSpacing: spacing.horizontal, verticalSpacing: spacing.vertical) {
          ForEach(rowRuns.indices, id: \.self) { rowIndex in
            let rowRun = rowRuns[rowIndex]
            let rowContent = content[rowRun.range]
            let columnRuns = rowContent.blockRuns(parent: rowRun.intent)

            GridRow {
              ForEach(columnRuns.indices, id: \.self) { columnIndex in
                let cellRun = columnRuns[columnIndex]
                let cellContent = rowContent[cellRun.range]

                TableCell(cellContent, row: rowIndex, column: columnIndex)
                  .gridColumnAlignment(alignment(for: columnIndex))
              }
            }
          }
        }
      }
    }

    private var indentationLevel: Int {
      content.runs.first?.presentationIntent?.indentationLevel ?? 0
    }

    private func alignment(for columnIndex: Int) -> HorizontalAlignment {
      guard columnIndex < columns.count else {
        return .leading
      }

      switch columns[columnIndex].alignment {
      case .left:
        return .leading
      case .center:
        return .center
      case .right:
        return .trailing
      @unknown default:
        return .leading
      }
    }
  }
}

// Read below the table style's spacing modifier so the Grid uses it on its first measurement.
private struct TableSpacingReader<Content: View>: View {
  @Environment(\.tableCellSpacing) private var spacing
  private let content: (StructuredText.TableCell.Spacing) -> Content

  init(@ViewBuilder content: @escaping (StructuredText.TableCell.Spacing) -> Content) {
    self.content = content
  }

  var body: some View { content(spacing) }
}

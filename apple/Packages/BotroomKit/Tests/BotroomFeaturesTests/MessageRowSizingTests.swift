// Adapted from Textual PR 90 at e7e269ff3f5ae21eae1ee5cfab4931dc15c278b3 (MIT): ../Textual/LICENSE.
#if os(iOS) && !targetEnvironment(macCatalyst)
  import SwiftUI
  import Testing
  import UIKit

  @testable import BotroomFeatures
  @testable import BotroomDesign

  @MainActor
  @Suite(.serialized) struct MessageRowSizingTests {
    @Test(arguments: [DynamicTypeSize.large, .accessibility3])
    func messageCellsKeepTheirFirstHeight(typeSize: DynamicTypeSize) throws {
      Typography.registerFonts()
      let heights = RowHeights()
      let rows = (0..<60).map { Self.markdown[$0 % Self.markdown.count] }
      let collectionView = UICollectionView(
        frame: .zero,
        collectionViewLayout: UICollectionViewCompositionalLayout.list(
          using: UICollectionLayoutListConfiguration(appearance: .plain)
        )
      )
      let cell = UICollectionView.CellRegistration<UICollectionViewCell, Int> { cell, _, index in
        cell.contentConfiguration = UIHostingConfiguration {
          BotBubble(text: rows[index])
            .dynamicTypeSize(typeSize)
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self, of: \.size.height) {
              heights.record($0, row: index)
            }
            .id(index)
        }
      }
      let dataSource = UICollectionViewDiffableDataSource<Int, Int>(
        collectionView: collectionView
      ) {
        $0.dequeueConfiguredReusableCell(using: cell, for: $1, item: $2)
      }
      var snapshot = NSDiffableDataSourceSnapshot<Int, Int>()
      snapshot.appendSections([0])
      snapshot.appendItems(Array(rows.indices))
      dataSource.apply(snapshot, animatingDifferences: false)

      let viewController = UIViewController()
      viewController.view = collectionView
      let window = MessageSizingWindow(viewController)
      withExtendedLifetime(dataSource) {
        scrollToEndAndBack(collectionView, window: window, rowCount: rows.count)
      }

      #expect(heights.rowCount == rows.count)
      #expect(heights.resizedRows.isEmpty, "\(heights.summary)")
    }

    private func scrollToEndAndBack(
      _ scrollView: UIScrollView, window: MessageSizingWindow<some UIViewController>, rowCount: Int
    ) {
      for direction: CGFloat in [1, -1] {
        for _ in 0..<(rowCount * 40) {
          let previous = scrollView.contentOffset.y
          let minimum = -scrollView.adjustedContentInset.top
          let offset = scrollView.contentOffset.y + direction * scrollView.bounds.height / 3
          scrollView.contentOffset.y = min(
            max(offset, minimum),
            max(minimum, scrollView.contentSize.height - scrollView.bounds.height
              + scrollView.adjustedContentInset.bottom)
          )
          window.settle()
          if abs(scrollView.contentOffset.y - previous) < 0.5 { break }
        }
      }
    }
  }

  extension MessageRowSizingTests {
    @MainActor
    final class RowHeights {
      private var heights: [Int: [CGFloat]] = [:]

      var rowCount: Int {
        heights.count
      }

      var resizedRows: [Int] {
        heights.filter { $0.value.count > 1 }.keys.sorted()
      }

      var summary: String {
        let examples = resizedRows.prefix(4).map { row in
          "row \(row): \(heights[row, default: []].map { Int($0.rounded()) })"
        }
        return "\(resizedRows.count) of \(rowCount) rows changed height after their first layout"
          + (examples.isEmpty ? "" : ", " + examples.joined(separator: ", "))
      }

      func record(_ height: CGFloat, row: Int) {
        if let last = heights[row]?.last, abs(last - height) < 0.5 {
          return
        }
        heights[row, default: []].append(height)
      }
    }

    fileprivate static let markdown = [
      """
      The sky above the port was the color of television, tuned to a dead channel.

      It was a bright cold day in April, and the clocks were striking thirteen.
      """,
      """
      ## A heading

      A paragraph under a heading, with `code` and **strong** text.
      """,
      """
      Things to pack:

      - A towel
      - A **guide**
      - A sense of humor that survives the end of the world
      """,
      """
      1. First
      2. Second, with enough text to wrap onto the next line on a phone
      3. Third
      """,
      "> A block quote with *emphasis*.",
      "A single paragraph.",
      "Before the table.\n\n| Choice | Travel |\n| --- | ---: |\n| Train | 45 min |\n| Bus | 60 min |\n\nAfter the table.",
      "Before the code.\n\n```swift\nlet value = 42\nprint(value)\n```\n\nAfter the code.",
      "Before the image.\n\n![A quiet garden](https://images.example.com/garden.png)\n\nAfter the image.",
    ]
  }
#endif

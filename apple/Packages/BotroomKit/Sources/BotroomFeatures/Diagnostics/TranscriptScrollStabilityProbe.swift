#if DEBUG && os(iOS)
import SwiftUI
import UIKit

@MainActor final class TranscriptScrollStabilityProbe: NSObject {
  static var enabled: Bool { ConversationScrollFixture.stability }
  static var fixedRows: Bool { ConversationScrollFixture.fixedRows }

  struct Row: Encodable {
    var y: Double
    var height: Double
  }
  struct Sample: Encodable {
    var time: Double
    var offset: Double
    var contentHeight: Double
    var finger: Double
    var dragging: Bool
    var decelerating: Bool
    var rows: [String: Row]
    var configurations: Int
    var updates: Int
  }
  struct Correction: Encodable { var time: Double; var from: Double; var to: Double }
  struct Event: Encodable { var time: Double; var name: String; var values: [String: String] }
  struct Report: Encodable {
    let version = 1
    var fixedRows: Bool
    var samples: [Sample]
    var corrections: [Correction]
    var events: [Event]
  }

  private weak var collection: UIScrollView?
  private var link: CADisplayLink?
  private var started = 0.0
  private var configurations = 0
  private var updates = 0
  private var samples: [Sample] = []
  private var corrections: [Correction] = []
  private var events: [Event] = []
  private var endWait: Task<Void, Never>?

  func begin(_ collection: UIScrollView) {
    end()
    self.collection = collection
    samples = []
    corrections = []
    events = []
    configurations = 0
    updates = 0
    started = CACurrentMediaTime()
    let link = CADisplayLink(target: self, selector: #selector(sample))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 60, preferred: 60)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  func configured() { if link != nil { configurations += 1 } }
  func updated() { if link != nil { updates += 1 } }
  func record(_ name: String, _ values: [String: String]) {
    if link != nil { events.append(Event(time: CACurrentMediaTime() - started, name: name, values: values)) }
  }
  func corrected(from: CGFloat, to: CGFloat) {
    if link != nil { corrections.append(Correction(time: CACurrentMediaTime() - started, from: from, to: to)) }
  }

  func finishAfterSettling() {
    endWait?.cancel()
    endWait = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
      self?.end()
    }
  }

  @objc private func sample() {
    guard let collection, samples.count < 2_000 else { return }
    var rows: [String: Row] = [:]
    if let view = collection as? UICollectionView,
       let source = view.dataSource as? UICollectionViewDiffableDataSource<Int, String> {
      for path in view.indexPathsForVisibleItems {
        guard let id = source.itemIdentifier(for: path), id.hasPrefix("row:"), let frame = view.layoutAttributesForItem(at: path)?.frame else { continue }
        rows[id] = Row(y: frame.minY - view.contentOffset.y, height: frame.height)
      }
    }
    samples.append(Sample(time: CACurrentMediaTime() - started,
                          offset: collection.contentOffset.y, contentHeight: collection.contentSize.height,
                          finger: collection.panGestureRecognizer.translation(in: collection.window).y,
                          dragging: collection.isDragging, decelerating: collection.isDecelerating,
                          rows: rows, configurations: configurations, updates: updates))
  }

  func end() {
    endWait?.cancel()
    endWait = nil
    guard let link else { return }
    sample()
    link.invalidate()
    self.link = nil
    let file = FileManager.default.temporaryDirectory.appending(path: "botroom-scroll-stability.json")
    do {
      let report = Report(fixedRows: Self.fixedRows, samples: samples, corrections: corrections, events: events)
      try JSONEncoder().encode(report).write(to: file, options: .atomic)
      print("[scroll-stability-probe] samples=\(samples.count) rowsConfigured=\(configurations) updates=\(updates) trace=\(file.path)")
    } catch {
      print("[scroll-stability-probe] could not save trace: \(error)")
    }
  }
}

extension View {
  @ViewBuilder func stabilityControlRow() -> some View {
    if TranscriptScrollStabilityProbe.fixedRows { frame(height: 80).clipped() }
    else { self }
  }
}
#endif

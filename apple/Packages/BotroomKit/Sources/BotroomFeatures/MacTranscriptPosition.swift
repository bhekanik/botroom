#if os(macOS)
import BotroomCore
import os
import SwiftUI

@MainActor final class MacTranscriptPosition {
  #if DEBUG
  nonisolated static let tracing = ProcessInfo.processInfo.environment["BOTROOM_UNREAD_LAYOUT_TRACE"] == "1"
  #endif
  struct Anchor { let id: String; let offset: CGFloat }
  var rows: [String: CGRect] { rowFrames.frames }
  private var rowFrames = TranscriptRowFrames()
  var viewport: CGRect = .zero
  var nearTop = false
  var canLoadEarlier: Bool { active && restoration == nil }
  private(set) var saved: Anchor?
  private var restoration: Anchor?
  private var previousSize: CGSize = .zero
  private var queued = false
  private var active = false
  private var generation = 0

  func start() {
    active = true
    previousSize = .zero
  }

  func report(_ id: String, frame: CGRect, owner: UUID) { rowFrames.report(id, frame: frame, owner: owner) }
  func forget(_ id: String, owner: UUID) { rowFrames.forget(id, owner: owner) }
  func clearRows() { rowFrames.clear() }

  func restore(id: String, offset: CGFloat) {
    restoration = Anchor(id: id, offset: offset)
  }

  func layoutChanged(followingBottom: @escaping () -> Bool, userScrolling: @escaping () -> Bool,
                     place: @escaping (String, UnitPoint) -> Void) {
    guard !queued, active else { return }
    queued = true
    let expected = generation
    Task { @MainActor [weak self] in
      await Task.yield()
      guard let self, active, generation == expected else { return }
      queued = false
      guard viewport.height > 0 else { return }
      if userScrolling() {
        restoration = nil
        previousSize = viewport.size
        saved = followingBottom() ? nil : anchor()
        return
      }
      if previousSize != .zero, previousSize != viewport.size, !followingBottom(), restoration == nil {
        restoration = saved
      }
      previousSize = viewport.size
      #if DEBUG
      if Self.tracing, let target = restoration {
        BotroomLog.diagnostics.debug("UNREAD-RESTORE id=\(target.id, privacy: .private) offset=\(target.offset, privacy: .public)")
      }
      #endif
      if let target = restoration, rows[target.id] == nil {
        place(target.id, .top)
        return
      }
      if let target = restoration, let row = rows[target.id] {
        let delta = row.minY - viewport.minY - target.offset
        #if DEBUG
        if Self.tracing { BotroomLog.diagnostics.debug("UNREAD-RESTORE-DELTA id=\(target.id, privacy: .private) delta=\(delta, privacy: .public)") }
        #endif
        let reference = abs(viewport.height - row.height) > 0.5 ? (key: target.id, value: row) : rows
          .filter { $0.value.intersects(viewport) && abs(viewport.height - $0.value.height) > 0.5 }
          .min { $0.value.minY < $1.value.minY }
        if abs(delta) > 0.5, let reference {
          let offset = reference.value.minY - viewport.minY - delta
          place(reference.key, UnitPoint(x: 0, y: offset / (viewport.height - reference.value.height)))
          return
        }
        restoration = nil
      }
      if restoration == nil { saved = followingBottom() ? nil : anchor() }
    }
  }

  func cancelRestoration() { restoration = nil }

  func stop() {
    active = false
    restoration = nil
    generation &+= 1
    queued = false
  }

  private func anchor() -> Anchor? {
    rows.filter { $0.value.intersects(viewport) && $0.value.maxY > viewport.minY }
      .min { $0.value.minY < $1.value.minY }
      .map { Anchor(id: $0.key, offset: $0.value.minY - viewport.minY) }
  }

  func isBlankViewport(hasContent: Bool) -> Bool {
    guard hasContent, viewport.height > 0 else { return false }
    return position() == nil
  }

  func position() -> ScrollPosition? {
    guard viewport.height > 0 else { return nil }
    let visible = rows.filter { $0.value.intersects(viewport) && $0.value.maxY > viewport.minY }
      .sorted { $0.value.minY < $1.value.minY }
    guard let row = visible.first(where: { abs(viewport.height - $0.value.height) > 0.5 }) else {
      return visible.first.map { ScrollPosition(id: $0.key, anchor: .top) }
    }
    let difference = viewport.height - row.value.height
    let alignment = (row.value.minY - viewport.minY) / difference
    return ScrollPosition(id: row.key, anchor: UnitPoint(x: 0, y: alignment))
  }
}
#endif

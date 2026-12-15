#if os(macOS)
import SwiftUI

struct TranscriptRowFrames {
  private(set) var frames: [String: CGRect] = [:]
  private var copies: [String: [(owner: UUID, frame: CGRect)]] = [:]

  subscript(id: String) -> CGRect? { frames[id] }

  mutating func report(_ id: String, frame: CGRect, owner: UUID) {
    var held = copies[id] ?? []
    if let index = held.firstIndex(where: { $0.owner == owner }) {
      held[index].frame = frame
    } else {
      held.append((owner, frame))
    }
    keep(held, for: id)
  }

  mutating func forget(_ id: String, owner: UUID) {
    guard let held = copies[id] else { return }
    keep(held.filter { $0.owner != owner }, for: id)
  }

  mutating func clear() {
    frames = [:]
    copies = [:]
  }

  private mutating func keep(_ held: [(owner: UUID, frame: CGRect)], for id: String) {
    copies[id] = held.isEmpty ? nil : held
    frames[id] = held.last?.frame
  }
}

@MainActor private final class RowCopy {
  let id = UUID()
  var frame: CGRect?
  var shown = false
}

struct TranscriptRowPlace: ViewModifier {
  let report: @MainActor (CGRect, UUID) -> Void
  let forget: @MainActor (UUID) -> Void
  @State private var copy = RowCopy()

  func body(content: Content) -> some View {
    content
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
        copy.frame = frame
        if copy.shown { report(frame, copy.id) }
      }
      .onAppear {
        copy.shown = true
        if let frame = copy.frame { report(frame, copy.id) }
      }
      .onDisappear {
        copy.shown = false
        forget(copy.id)
      }
  }
}
#endif

#if DEBUG
import SwiftUI

@MainActor final class TranscriptScrollProbe {
  var owner: UUID?
  var jump: (() -> Void)?
  var jumpVisible: (() -> Bool)?
  var scrollToStart: (() -> Void)?
  #if os(macOS)
  var rowFrames: [String: CGRect] { rows.frames }
  var rows = TranscriptRowFrames()
  var viewportFrame: CGRect?
  var fixedRowHeight: CGFloat?
  var phase: ScrollPhase = .idle
  var renderedCount: (() -> Int)?
  var userPosition: (() -> Bool)?
  #endif
}

extension EnvironmentValues {
  @Entry var transcriptScrollProbe: TranscriptScrollProbe? = nil
}
#endif

#if DEBUG && os(macOS)
import SwiftUI

extension View {
  func macScrollRow(probe: TranscriptScrollProbe?, id: String) -> some View {
    frame(height: probe?.fixedRowHeight)
      .modifier(TranscriptRowPlace { probe?.rows.report(id, frame: $0, owner: $1) } forget: { probe?.rows.forget(id, owner: $0) })
  }

  func macScrollViewport(probe: TranscriptScrollProbe?) -> some View {
    onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
      probe?.viewportFrame = frame
    }
  }
}
#endif

#if DEBUG && os(iOS)
import SwiftUI
import Textual

struct ScrollBenchmarkTableControl: ViewModifier {
  private static let original = ConversationScrollFixture.measuring
    && ProcessInfo.processInfo.arguments.contains("--scroll-benchmark-original-tables")

  func body(content: Content) -> some View {
    if Self.original { content.textual.tableStyle(.default) }
    else { content }
  }
}
#endif

import BotroomCore
import BotroomDesign
import SwiftUI
import Textual

enum MessageRenderer: String, CaseIterable, Sendable {
  case textual
  case attributedString
}

extension EnvironmentValues {
  @Entry var messageRenderer: MessageRenderer = .textual
}

struct MessageText: View {
  let markdown: String
  var media: [String: String]? = nil
  @Environment(\.messageRenderer) private var renderer
  @Environment(\.conversationFont) private var conversationFont
  @State private var parsed = MessageMarkupMemo()

  var body: some View {
    if let parts = parsed.parts(for: markdown) {
      VStack(alignment: .leading, spacing: 10) {
        ForEach(parts.indices, id: \.self) { index in
          switch parts[index] {
          case .text(let text):
            if renderer == .textual {
              textual(StructuredText(markdown, parser: ParsedMessageMarkup(content: text)))
            } else {
              Text(text).font(conversationFont).foregroundStyle(Palette.foreground).textSelection(.enabled)
            }
          case .image(let url, let alt):
            MessageImage(source: MessageImageSource(raw: url.absoluteString, signatures: media), alt: alt)
          }
        }
      }
    } else { words }
  }

  @ViewBuilder private var words: some View {
    switch renderer {
    case .textual:
      textual(StructuredText(markdown: markdown))
    case .attributedString:
      Text(Self.attributed(markdown))
        .font(conversationFont)
        .foregroundStyle(Palette.foreground)
        .textSelection(.enabled)
    }
  }

  private func textual(_ content: StructuredText) -> some View {
    content
      .font(conversationFont)
      .foregroundStyle(Palette.foreground)
      .textual.textSelection(.enabled)
      .textual.headingStyle(CappedHeadingStyle())
      #if os(iOS)
      #if DEBUG
      .modifier(ScrollBenchmarkTableControl())
      #endif
      .textual.tableStyle(MessageTableStyle())
      #endif
  }

  static func attributed(_ markdown: String) -> AttributedString {
    let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
    return (try? AttributedString(markdown: markdown, options: options)) ?? AttributedString(markdown)
  }
}

struct CappedHeadingStyle: StructuredText.HeadingStyle {
  private static let fontScales: [CGFloat] = [1.18, 1.12, 1.06, 1, 1, 1]

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .textual.fontScale(Self.fontScales[min(max(configuration.headingLevel, 1), 6) - 1])
      .textual.blockSpacing(.fontScaled(top: 1.0, bottom: 0.5))
      .fontWeight(.semibold)
  }
}

import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

enum CardAccent {
  static func hex(_ bot: RosterBot, dark: Bool) -> String {
    let color = FacePalette.shared.body(RosterFace.spec(for: bot).color, theme: dark ? .dark : .light)
    let parts = [color.red, color.green, color.blue].map { Int(($0 * 255).rounded()) }
    return String(format: "#%02x%02x%02x", parts[0], parts[1], parts[2])
  }
}

struct InlineCard: View {
  let output: TranscriptOutput
  let context: MessageActionContext
  let open: () -> Void
  @State private var source: SealedSource?
  @State private var problem: String?
  @State private var attempt = 0
  @State private var estimate: Double = 160
  @State private var measured: Double?
  @Environment(\.colorScheme) private var scheme

  init(output: TranscriptOutput, context: MessageActionContext, open: @escaping () -> Void) {
    self.output = output; self.context = context; self.open = open
    _measured = State(initialValue: context.room.botProfiles.outputs.cardHeight(key))
  }

  private var key: BotOutputs.CardKey { BotOutputs.CardKey(chatId: context.chatId, callId: output.callId) }

  private struct Key: Hashable { let attempt: Int; let dark: Bool; let call: String }
  private static let failure = "Couldn’t open this card. Try again."

  private var cut: Bool { (measured ?? 0) > CardHeight.inlineMaximum }

  var body: some View {
    VStack(spacing: 0) {
      content
        .frame(maxWidth: .infinity)
        .frame(height: problem == nil ? CardHeight.clamp(measured ?? estimate) : nil)
      if cut {
        Divider().overlay(Palette.border)
        Button(action: open) {
          Label("See all of it", systemImage: "arrow.up.left.and.arrow.down.right").font(ConversationAppearance.caption).foregroundStyle(Palette.muted)
            .frame(maxWidth: .infinity, minHeight: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("conversation.card.all")
      }
    }
      .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      .task(id: Key(attempt: attempt, dark: scheme == .dark, call: output.callId)) { await read() }
      .accessibilityElement(children: .contain)
      .accessibilityLabel(output.title)
      .accessibilityIdentifier("conversation.card.\(output.callId)")
  }

  @ViewBuilder private var content: some View {
    if let problem {
      VStack(alignment: .leading, spacing: 8) {
        Text(problem).font(Typography.meta).foregroundStyle(Palette.muted).accessibilityIdentifier("conversation.card.problem")
        Button(Copy.tryAgain) { attempt += 1 }.buttonStyle(.plain).foregroundStyle(Palette.primary)
          #if os(iOS)
          .frame(minHeight: 44)
          #endif
      }
      .padding(14)
      .frame(maxWidth: .infinity, alignment: .leading)
    } else if let source {
      SealedWebView(source: source, reopen: {}, outside: { _ in }, failed: { problem = Self.failure }, loaded: {}, downloaded: { _ in },
                    measured: remember, prompted: prefill)
    } else {
      Text("Opening card…").font(Typography.meta).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityLabel("Opening")
    }
  }

  private func prefill(_ prompt: String) {
    guard context.availability.canWrite else { return }
    context.composer.prefill(prompt)
  }

  private func remember(_ height: Double) {
    measured = height
    context.room.botProfiles.outputs.remember(height: height, for: key)
  }

  private func read() async {
    problem = nil
    switch await context.room.botProfiles.outputs.card(chatId: context.chatId, callId: output.callId, dark: scheme == .dark,
                                                       accent: CardAccent.hex(context.bot, dark: scheme == .dark)) {
    case .value(let document):
      estimate = CardHeight.estimate(String(decoding: document.html, as: UTF8.self))
      source = .card(document, app: context.room.botProfiles.outputs.app, inline: true)
    case .failed(let message): problem = message
    case .dropped: break
    }
  }
}

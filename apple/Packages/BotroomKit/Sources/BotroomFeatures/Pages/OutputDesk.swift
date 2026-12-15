import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

enum OpenedOutput: Identifiable, Equatable {
  case page(id: String, title: String)
  case card(chatId: String, callId: String, title: String)
  case html(OpenedFile)

  var id: String {
    switch self {
    case .page(let id, _): "page-\(id)"
    case .card(_, let callId, _): "card-\(callId)"
    case .html(let file): "html-\(file.name)"
    }
  }

  var title: String {
    switch self {
    case .page: "Page"
    case .card(_, _, let title): title
    case .html(let file): file.name
    }
  }
}

struct OutputOpener: Equatable {
  let chatId: String
  let owner: ObjectIdentifier
  let open: @MainActor (OpenedOutput) -> Void
  nonisolated static func == (a: Self, b: Self) -> Bool { a.chatId == b.chatId && a.owner == b.owner }
}

extension EnvironmentValues {
  @Entry var outputOpener: OutputOpener? = nil
}

@MainActor @Observable
final class OutputDesk {
  var opened: OpenedOutput?
}

extension View {
  func opensOutputs(_ desk: OutputDesk, bot: RosterBot, room: RoomStore, thread: String? = nil, prefills: Bool = true) -> some View {
    modifier(OutputPresentation(desk: desk, bot: bot, room: room, thread: thread, prefills: prefills))
  }
}

private struct OutputPresentation: ViewModifier {
  @Bindable var desk: OutputDesk
  let bot: RosterBot
  let room: RoomStore
  let thread: String?
  let prefills: Bool

  func body(content: Content) -> some View {
    content.sheet(item: $desk.opened) { opened in
      OutputSheet(output: opened, bot: bot, outputs: room.botProfiles.outputs, prefill: fill).environment(\.openURL, OpenURLAction { _ in .systemAction })
    }
  }

  private var fill: ((String) -> Void)? {
    guard prefills else { return nil }
    let room = room, botId = bot.id
    if let thread {
      guard room.canWrite(inThread: thread) else { return nil }
      return { prompt in
        guard room.canWrite(inThread: thread) else { return }
        room.composer(forThread: thread, botId: botId).prefill(prompt)
      }
    }
    return { prompt in
      guard room.conversationContext(forBot: botId)?.access.canWrite == true else { return }
      room.composer(forBot: botId).prefill(prompt)
    }
  }
}

struct OutputSheet: View {
  let output: OpenedOutput
  let bot: RosterBot
  let outputs: BotOutputs
  var prefill: ((String) -> Void)? = nil
  @State private var source: SealedSource?
  @State private var problem: String?
  @State private var loading = true
  @State private var attempt = 0
  @State private var lastReopen: Date?
  @State private var leaving: URL?
  @State private var download: OpenedFile?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @Environment(\.colorScheme) private var scheme

  private struct Key: Hashable { let attempt: Int; let dark: Bool }
  private var key: Key {
    if case .card = output { return Key(attempt: attempt, dark: scheme == .dark) }
    return Key(attempt: attempt, dark: false)
  }

  var body: some View {
    NavigationStack {
      content
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.background)
        .navigationTitle(output.title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(Copy.done) { dismiss() }.accessibilityIdentifier("output.close")
          }
          if let source, !source.scripts, problem == nil {
            ToolbarItem(placement: .primaryAction) {
              Text("Scripts off").font(Typography.caption).foregroundStyle(Palette.muted).fixedSize()
                .accessibilityIdentifier("output.scriptsOff")
            }
          }
        }
    }
    #if os(macOS)
    .frame(minWidth: 640, idealWidth: 920, minHeight: 480, idealHeight: 680)
    #else
    .presentationDetents([.large])
    #endif
    .task(id: key) { await read() }
    .alert(linkTitle, isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }), presenting: leaving) { url in
      Button("Open") { openURL(url) }
      Button(Copy.cancel, role: .cancel) {}
    } message: { Text($0.absoluteString) }
    .savesFile($download) { problem = $0 }
  }

  @ViewBuilder private var content: some View {
    if let problem {
      VStack(spacing: 12) {
        Text(problem).font(Typography.body).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
          .accessibilityIdentifier("output.problem")
        Button(Copy.tryAgain) { attempt += 1 }.buttonStyle(.plain).foregroundStyle(Palette.primary).frame(minHeight: 44)
      }
      .padding(24)
    } else if let source {
      SealedWebView(source: source, reopen: reopen, outside: leave, failed: { problem = failure }, loaded: { loading = false }, downloaded: { download = $0 },
                    prompted: { prompt in
                      guard let prefill else { return }
                      prefill(prompt)
                      dismiss()
                    })
        .overlay { if loading { Text("Opening…").font(Typography.meta).foregroundStyle(Palette.muted).accessibilityLabel("Opening") } }
        #if os(iOS)
        .ignoresSafeArea(edges: .bottom)
        #endif
    } else {
      Text("Opening…").font(Typography.meta).foregroundStyle(Palette.muted).accessibilityLabel("Opening")
    }
  }

  private var failure: String {
    switch output {
    case .page: "Couldn’t open this page. Try again."
    case .card: "Couldn’t open this card. Try again."
    case .html: "Couldn’t open this file. Try again."
    }
  }

  private var linkTitle: String {
    switch output {
    case .page: "This page links to"
    case .card: "This card links to"
    case .html: "This file links to"
    }
  }

  private var accent: String? { CardAccent.hex(bot, dark: scheme == .dark) }

  private func leave(_ url: URL) {
    if case .page = output, case .shell = source?.rules.kind { openURL(url) } else { leaving = url }
  }

  private func reopen() {
    if let lastReopen, Date.now.timeIntervalSince(lastReopen) < 10 { problem = failure; return }
    lastReopen = .now
    attempt += 1
  }

  private func read() async {
    problem = nil
    loading = true
    switch output {
    case .page(let id, _):
      switch await outputs.page(id) {
      case .value(let opening): source = .page(opening, app: outputs.app)
      case .failed(let message): problem = message
      case .dropped: break
      }
    case .card(let chatId, let callId, _):
      switch await outputs.card(chatId: chatId, callId: callId, dark: scheme == .dark, accent: accent) {
      case .value(let document): source = .card(document, app: outputs.app, inline: false)
      case .failed(let message): problem = message
      case .dropped: break
      }
    case .html(let file):
      if let document = SealedDocument.file(file.data) { source = .document(document, app: outputs.app) } else { problem = failure }
    }
  }
}

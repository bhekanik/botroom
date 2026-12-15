import BotroomCore
import BotroomDesign
import SwiftUI
import UniformTypeIdentifiers

struct AboutYouView: View {
  let settings: AboutYouStore
  let bots: [RosterBot]
  let address: BotroomAddress
  @State private var editor: AboutYouEditor?
  @State private var edited: AboutYouTarget?
  @State private var forgetting: String?
  @State private var document: AboutYouDocument?
  @State private var savingFile = false

  var body: some View {
    Form {
      if let problem = pageProblem { Section { AboutYouProblem(message: problem, settings: settings) } }
      if let value = settings.value {
        Section {
          Toggle(isOn: Binding(get: { settings.enabled }, set: { on in Task { await settings.set(.enabled(on)) } })) {
            Text("Use About you in my chats")
            Text("All your bots read this in your own chats, so they know you. Never in chats other people can see.")
              .font(.footnote).foregroundStyle(Palette.muted)
          }
          .disabled(!settings.canChange)
          .accessibilityIdentifier("settings.aboutYou.enabled")
        }
        Section("What your bots know") {
          Button { editor = .add } label: { Label("Add something", systemImage: "plus") }
            .accessibilityIdentifier("settings.aboutYou.add")
          if !value.entries.isEmpty {
            Button(action: export) { Label(settings.exporting ? "Exporting…" : "Export", systemImage: "arrow.down.to.line") }
              .disabled(settings.exporting || settings.pending != nil)
              .accessibilityIdentifier("settings.aboutYou.export")
          }
          if let notice = settings.notice {
            Text(notice).foregroundStyle(Palette.muted).accessibilityIdentifier("settings.aboutYou.notice")
          }
          if value.entries.isEmpty { nothing }
        }
        let groups = value.groups
        ForEach(groups) { group in
          Section {
            ForEach(group.entries) { entry in
              AboutYouEntryRow(entry: entry, value: value, settings: settings, address: address, forgetting: $forgetting) { editor = .edit(entry) }
            }
          } header: {
            ViewThatFits(in: .horizontal) {
              HStack { title(group, value) }
              VStack(alignment: .leading) { title(group, value) }
            }
          } footer: {
            if group.id == groups.last?.id {
              ModelsFootnote(lines: [.init(text: "Bots save something here when you tell them about yourself, and say “Remembered about you” in the chat with Undo. Your model provider receives it with every message in your own chats.")])
            }
          }
        }
      } else if settings.error == nil {
        Section { Text("Loading…").foregroundStyle(.secondary) }
      }
      if let memory { Section { memoryLink(memory) } }
    }
    .formStyle(.grouped)
    .navigationTitle("About you")
    .task { await settings.watch() }
    .sheet(item: $editor, onDismiss: { if let target = edited { settings.abandon(target) } }) { editor in
      AboutYouEntrySheet(editor: editor, settings: settings).onAppear { edited = editor.target }
    }
    .fileExporter(isPresented: $savingFile, document: document, contentType: AboutYouDocument.type, defaultFilename: "about-you.md") { result in
      if case .failure(let error) = result { settings.exportFailed(error.localizedDescription) }
      document = nil
    }
    .onChange(of: settings.settledLate) { _, change in
      guard change != nil else { return }
      settings.acknowledgeSettled()
      editor = nil
      forgetting = nil
    }
    .onChange(of: settings.notice) { _, notice in
      if let notice { AccessibilityNotification.Announcement(notice).post() }
    }
  }

  @ViewBuilder private func title(_ group: AboutYouGroup, _ value: AboutYouSnapshot) -> some View {
    Text(AboutYouWords.label(group.category))
    if value.sensitiveCategories.contains(group.category) { SensitiveLabel() }
  }

  private var pageProblem: String? {
    guard let error = settings.error else { return nil }
    if case .entry(let id) = settings.errorTarget, settings.value?.entries.contains(where: { $0.id == id }) == true { return nil }
    return settings.value == nil && settings.errorTarget == nil ? "Couldn’t load About you. \(error)" : error
  }

  private var nothing: some View {
    VStack(spacing: 8) {
      Image(systemName: "person.text.rectangle").imageScale(.large).foregroundStyle(Palette.muted).accessibilityHidden(true)
      Text("Nothing yet")
      Text("When you tell a bot something about yourself, like that you’re vegetarian, it’s saved here and all your bots know it in your own chats.")
        .font(.footnote).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 16)
    .accessibilityElement(children: .combine)
  }

  private var memory: URL? { bots.first.flatMap { WebPanel.url(address, botId: $0.id, chatId: nil, panel: "memory") } }

  private func memoryLink(_ url: URL) -> some View {
    Link(destination: url) {
      HStack {
        VStack(alignment: .leading, spacing: 2) {
          Text("What each bot remembers").foregroundStyle(Palette.foreground)
          Text("Each bot’s own notes are in its panel, on the Memory tab.").font(.footnote).foregroundStyle(Palette.muted)
        }
        Spacer()
        OpensWeb()
      }
      .contentShape(Rectangle())
    }
    .accessibilityHint("Opens Botroom on the web")
    .accessibilityIdentifier("settings.aboutYou.memory")
  }

  private func export() {
    Task {
      guard let markdown = await settings.export() else { return }
      document = AboutYouDocument(markdown: markdown)
      savingFile = true
    }
  }
}

struct AboutYouProblem: View {
  let message: String
  let settings: AboutYouStore

  var body: some View {
    Text(message).foregroundStyle(Palette.destructive).accessibilityIdentifier("settings.aboutYou.problem")
    Button(settings.value == nil ? "Try again" : "Check again") { Task { await settings.refresh() } }
      .disabled(settings.busy)
      .accessibilityIdentifier("settings.aboutYou.retry")
  }
}

struct OpensWeb: View {
  var body: some View {
    Image(systemName: "arrow.up.right").imageScale(.small).foregroundStyle(Palette.muted).accessibilityHidden(true)
  }
}

enum WebPanel {
  static func url(_ address: BotroomAddress, botId: String, chatId: String?, panel: String) -> URL? {
    if let chatId { return URL(string: "\(MessageLink.url(address, botId: botId, chatId: chatId, receivedId: nil))?panel=\(panel)") }
    var parts = URLComponents(url: address.origin, resolvingAgainstBaseURL: false)
    parts?.path = "/b/\(botId)"
    parts?.queryItems = [URLQueryItem(name: "panel", value: panel)]
    return parts?.url
  }
}

private struct SensitiveLabel: View {
  @State private var explained = false

  var body: some View {
    Button { explained = true } label: { Text("Sensitive").lineLimit(1).fixedSize() }
      .buttonStyle(.plain)
      .font(Typography.caption)
      .padding(.horizontal, 8).padding(.vertical, 2)
      .background(Palette.accent, in: Capsule())
      .foregroundStyle(Palette.muted)
      .textCase(nil)
      .help(Self.words)
      .accessibilityHint(Self.words)
      .popover(isPresented: $explained) {
        Text(Self.words).font(Typography.meta).padding(12).frame(width: 260).fixedSize(horizontal: false, vertical: true)
          .presentationCompactAdaptation(.popover)
      }
  }

  private static let words = "Personal. Used only in your own chats, never where others can see."
}

struct AboutYouDocument: FileDocument {
  static let type = UTType(filenameExtension: "md") ?? .plainText
  static let readableContentTypes = [type]
  let markdown: String

  init(markdown: String) { self.markdown = markdown }

  init(configuration: ReadConfiguration) throws {
    guard let data = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
    markdown = String(decoding: data, as: UTF8.self)
  }

  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: Data(markdown.utf8)) }
}

import BotroomCore
import BotroomDesign
import SwiftUI
import UniformTypeIdentifiers

struct ClearConversationView: View {
  let name: String
  let store: BotProfileStore
  let connected: Bool
  @State private var operationId = CommandClient.newOperationId()
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        ProfileRows {
          Section {
            VStack(alignment: .leading, spacing: 12) {
              Text("Clear the conversation with “\(name)”?").font(Typography.title)
              Text("\(name) stays, and the conversation starts empty. This removes, for good:").font(Typography.meta).foregroundStyle(Palette.muted)
              BulletLines(["Every message and reply in the conversation", "The files you attached, and computer files you did not save to the Library",
                           "Questions and approvals still waiting here"])
            }
            .padding(.vertical, 4)
          }
          Section("This stays:") {
            VStack(alignment: .leading, spacing: 12) {
              BulletLines(["The bot, what it remembers and knows, its schedules, its work and its computer",
                           "Files and pages in the Library, and every picture the bot made", "What it cost"])
              Text("Group chats and anyone else’s conversation with this bot are not touched.").font(Typography.meta).foregroundStyle(Palette.muted)
            }
            .padding(.vertical, 4)
          }
          BotCopySection(store: store, busy: store.clearing)
          Section {
            if let problem = store.problem(for: .clear) { ProfileProblemText(problem) }
            Button(store.clearing ? "Clearing…" : "Clear conversation", role: .destructive) {
              Task { if await store.clearConversation(operationId: operationId) == .done { dismiss() } }
            }
            .foregroundStyle(Palette.destructive)
            .disabled(store.clearing || !connected || !store.canChange)
            .accessibilityIdentifier("profile.clear.confirm")
          } footer: {
            if !connected { Text("Reconnect to clear a conversation.") }
          }
        }
      }
      .profileSheet("Clear conversation")
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(store.clearing) } }
    }
    .profileSheetSize(height: 600)
    .interactiveDismissDisabled(store.clearing)
    .onAppear { store.clearProblem(.clear) }
  }
}

struct DeleteBotView: View {
  let name: String
  let store: BotProfileStore
  let deleted: () -> Void
  @State private var confirm = ""
  @FocusState private var focused: Bool
  @Environment(\.dismiss) private var dismiss

  private var matches: Bool { confirm.trimmingCharacters(in: .whitespacesAndNewlines) == name }

  var body: some View {
    NavigationStack {
      Form {
        ProfileRows {
          Section {
            VStack(alignment: .leading, spacing: 12) {
              Text("Delete “\(name)”?").font(Typography.title)
              Text("This removes, for good:").font(Typography.meta).foregroundStyle(Palette.muted)
              BulletLines(["Its conversation and memory", "Its schedules and saved work", "Its computers and their files, on every machine"])
              Text("What it cost stays in your usage history.").font(Typography.meta).foregroundStyle(Palette.muted)
            }
            .padding(.vertical, 4)
          }
          BotCopySection(store: store, busy: store.deleting)
          Section {
            TextField("Type \(name) to delete it.", text: $confirm, prompt: Text(name))
              .labelsHidden()
              .autocorrectionDisabled()
              #if os(iOS)
              .textInputAutocapitalization(.never)
              #endif
              .focused($focused)
              .submitLabel(.done)
              .onSubmit(remove)
              .disabled(store.deleting)
              .accessibilityIdentifier("profile.delete.field")
            if let problem = store.problem(for: .delete) { ProfileProblemText(problem) }
            Button(store.deleting ? "Deleting…" : "Delete bot", role: .destructive, action: remove)
              .foregroundStyle(matches ? Palette.destructive : Palette.muted)
              .disabled(store.deleting || !matches || !store.canChange)
              .accessibilityIdentifier("profile.delete.confirm")
          } header: {
            Text("Type \(Text(name).bold()) to delete it.").textCase(nil)
          }
        }
      }
      .profileSheet("Delete bot")
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(store.deleting) } }
    }
    .profileSheetSize(height: 560)
    .interactiveDismissDisabled(store.deleting)
    .onAppear { store.clearProblem(.delete) }
  }

  private func remove() {
    guard matches, !store.deleting else { return }
    Task {
      if await store.delete(confirming: name) == .done {
        dismiss()
        deleted()
      }
    }
  }
}

private struct BulletLines: View {
  let lines: [String]
  init(_ lines: [String]) { self.lines = lines }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(lines, id: \.self) { line in
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text("•").accessibilityHidden(true)
          Text(line).fixedSize(horizontal: false, vertical: true)
        }
      }
    }
    .font(Typography.meta)
  }
}

private struct BotCopySection: View {
  let store: BotProfileStore
  let busy: Bool
  @State private var reading = false
  @State private var problem: String?
  @State private var document: MarkdownCopy?
  @State private var exporting = false
  @State private var saved: String?

  var body: some View {
    Section {
      Text(saved.map { "Copy saved as \($0)." } ?? "A file of the conversation and what it knows. You can skip this.")
        .font(Typography.meta).foregroundStyle(Palette.muted)
      Button {
        reading = true
        problem = nil
        Task {
          let result = await store.downloadCopy()
          reading = false
          switch result {
          case .copy(let copy): document = MarkdownCopy(copy: copy); exporting = true
          case .failed(let message): problem = message
          case .signedOut: break
          }
        }
      } label: {
        Label(reading ? "Preparing…" : saved == nil ? "Download a copy first" : "Download again", systemImage: saved == nil ? "arrow.down.circle" : "checkmark")
      }
      .foregroundStyle(Palette.primary)
      .disabled(busy || reading)
      .accessibilityIdentifier("profile.copy")
      if let problem { ProfileProblemText(problem) }
    }
    .fileExporter(isPresented: $exporting, document: document, contentType: MarkdownCopy.type, defaultFilename: document?.name) { result in
      switch result {
      case .success(let url): saved = url.lastPathComponent
      case .failure(let error): problem = error.localizedDescription
      }
    }
  }
}

private struct MarkdownCopy: FileDocument {
  static let type = UTType(filenameExtension: "md") ?? .plainText
  static let readableContentTypes = [type]
  let name: String
  let markdown: Data

  init(copy: BotCopy) { name = copy.name; markdown = copy.markdown }
  init(configuration: ReadConfiguration) throws { throw CocoaError(.featureUnsupported) }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: markdown) }
}

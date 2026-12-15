import BotroomCore
import BotroomDesign
import SwiftUI

struct FilesSheet: View {
  let store: ConversationFilesStore?
  let deleted: (ConversationFile) -> Void
  let add: (() -> Void)?
  var outputs: BotOutputs? = nil
  @State private var preview: URL?
  @State private var confirming: ConversationFile?
  @State private var saving: OpenedFile?
  @State private var downloading: String?
  @State private var problem: String?
  @State private var explains = false
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize

  static let limits = "Four files max. PNG/JPEG: 4 MiB, 16 MP. UTF-8 text: 256 KiB, first 16k characters. Other files: 25 MiB, opened on the bot’s computer."
  static let kept = [
    limits,
    "Unsent uploads expire after 24 hours; sent files 30 days after they’re linked. Hourly and startup cleanup removes the bytes.",
    "Delete removes the local bytes and stops future use as input. Earlier answers, provider transmissions and backups can’t be recalled.",
    "Restore all databases and the private attachment folder together; never restore older bytes over newer deletion records.",
  ]

  var body: some View {
    NavigationStack {
      Form {
        Section {
          if let files = store?.files, !files.isEmpty {
            ForEach(files) { file in row(file) }
          } else if let store, store.files == nil, store.error == nil {
            Text("Loading files…").font(Typography.meta).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .leading)
          } else if store?.files != nil || store == nil {
            HStack(spacing: 12) {
              Text("No private files in this chat.").font(Typography.meta).foregroundStyle(Palette.muted)
              Spacer(minLength: 4)
              if let add {
                Button("Add a file", action: add).font(Typography.meta.weight(.medium)).foregroundStyle(Palette.primary).buttonStyle(.plain)
                  .frame(minHeight: 44).contentShape(Rectangle()).accessibilityIdentifier("files.add")
              }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("files.empty")
          }
          if let problem { ProfileProblemText(problem) }
          if let store, let error = store.error, !store.fresh {
            ProfileProblemText(error)
            Button(store.busy ? "Trying…" : Copy.tryAgain) { Task { await store.refresh() } }.foregroundStyle(Palette.primary).disabled(store.busy)
              .accessibilityIdentifier("files.retry")
          }
        } header: {
          VStack(alignment: .leading, spacing: 12) {
            Text("When you send a message, the model gets attached photos and plain text. For other files it gets the name, type and size.")
              .font(Typography.meta).foregroundStyle(Palette.muted).textCase(nil).fixedSize(horizontal: false, vertical: true)
            Text("In this chat")
          }
        }
        Section {
          DisclosureGroup("How files are kept", isExpanded: $explains) {
            ForEach(Self.kept, id: \.self) { Text($0).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
          }
          .font(Typography.meta)
          .accessibilityIdentifier("files.kept")
        }
      }
      .groupForm()
      .background(Palette.background)
      .navigationTitle("Private conversation files")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("files.close") } }
    }
    .foregroundStyle(Palette.foreground)
    .task { await store?.refresh() }
    .previewsFile($preview)
    .savesFile($saving) { problem = $0 }
    .sheet(item: $confirming) { file in
      ConfirmSheet(title: "Delete \(file.name)?", message: "The private bytes are removed and the bot can’t use this file again. Answers it already gave stay in the chat.",
                   confirm: "Delete private bytes", retry: Copy.tryAgain, cancel: "Keep file") {
        guard let store else { return .dropped }
        let outcome = await store.delete(file)
        if outcome == .done { deleted(file) }
        return outcome
      }
    }
    #if os(macOS)
    .frame(width: 520, height: 480)
    #else
    .presentationBackground(Palette.background)
    #endif
  }

  private func row(_ file: ConversationFile) -> some View {
    let large = typeSize.isAccessibilitySize
    let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
    return layout {
      if !large { Image(systemName: "doc.text").font(.system(size: 15)).foregroundStyle(Palette.muted).frame(width: 20).accessibilityHidden(true) }
      if let outputs, file.canPreviewPDF {
        Button { download(file, previewIn: outputs) } label: {
          label(file, large: large)
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(downloading != nil)
        .accessibilityLabel("View PDF: \(file.name)")
      } else {
        label(file, large: large)
      }
      if !large { Spacer(minLength: 4) }
      if file.isLive {
        HStack(spacing: 4) {
          icon("Download \(file.name)", "arrow.down.circle", busy: downloading == file.id) { download(file) }
          icon("Delete \(file.name)", "trash", busy: store?.deleting == file.id) { confirming = file }
        }
      }
    }
    .frame(minHeight: 44)
  }

  private func label(_ file: ConversationFile, large: Bool) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(file.name).font(Typography.body).foregroundStyle(Palette.foreground).lineLimit(large ? 4 : 1).truncationMode(.middle)
      Text(outputs != nil && file.canPreviewPDF ? "\(file.status) · View PDF" : file.status)
        .font(Typography.caption).foregroundStyle(Palette.muted).accessibilityIdentifier("files.status.\(file.id)")
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("files.item.\(file.id)")
  }

  private func icon(_ label: String, _ symbol: String, busy: Bool, run: @escaping () -> Void) -> some View {
    Button(action: run) {
      Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Palette.muted).opacity(busy ? 0.4 : 1)
        .frame(width: 44, height: 44).contentShape(Rectangle())
    }
    .buttonStyle(.plain).disabled(busy).help(label).accessibilityLabel(label)
  }

  private func download(_ file: ConversationFile, previewIn outputs: BotOutputs? = nil) {
    guard let store, downloading == nil else { return }
    downloading = file.id
    problem = nil
    Task {
      let result = await store.download(file)
      downloading = nil
      switch result {
      case .value(let opened):
        guard let outputs else { saving = opened; return }
        guard let pdf = file.previewPDF(opened) else { problem = "Couldn’t preview this PDF. Try downloading it."; return }
        do { preview = try outputs.write(pdf) } catch { problem = "Couldn’t preview this PDF. Try downloading it." }
      case .failed(let words): problem = words
      case .dropped: break
      }
    }
  }
}

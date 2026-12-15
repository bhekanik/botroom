import BotroomCore
import BotroomDesign
import SwiftUI

struct TranscriptLibraryFile: View {
  let id: String
  let store: BotLibraryStore
  let outputs: BotOutputs
  @State private var preview: URL?
  @State private var saving: OpenedFile?
  @State private var problem: String?
  @State private var busy = false

  var body: some View {
    Group {
      if let item = store.items?.first(where: { $0.id == id && $0.mine && $0.kind == .saved }) {
        LibraryRow(symbol: "doc.text", name: item.name, line: item.line(place: nil), age: "",
                   problem: problem, busy: busy, identifier: "conversation.file.\(id)",
                   open: { read(item, save: false) }) {
          Button("Save a copy…") { read(item, save: true) }
        }
      } else if let error = store.filesError {
        Button(error + " Try again") { Task { await store.refresh() } }
      } else if store.filesFresh {
        Text("File unavailable").foregroundStyle(Palette.muted)
      } else {
        ProgressView()
      }
    }
    .task(id: id) { if store.items?.contains(where: { $0.id == id }) != true { await store.refresh() } }
    .previewsFile($preview)
    .savesFile($saving) { problem = $0 }
  }

  private func read(_ item: LibraryFile, save: Bool) {
    guard !busy else { return }
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      switch await outputs.file(item.id, named: item.name) {
      case .value(let file):
        if save || OpenedFiles.isHTML(file.name) { saving = file; return }
        do { preview = try outputs.write(file) } catch { problem = "Couldn’t open the file. Try again." }
      case .failed(let message): problem = message
      case .dropped: break
      }
    }
  }
}

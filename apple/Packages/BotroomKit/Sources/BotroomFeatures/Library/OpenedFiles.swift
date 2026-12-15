import BotroomCore
import BotroomDesign
import QuickLook
import SwiftUI
import UniformTypeIdentifiers

enum OpenedFiles {
  static func makeFolder() throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appending(path: "botroom-download-\(UUID().uuidString)", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
  }

  static func remove(_ folder: URL) { try? FileManager.default.removeItem(at: folder) }

  static func isHTML(_ name: String) -> Bool { ["html", "htm", "xhtml", "svg"].contains((name as NSString).pathExtension.lowercased()) }
}

struct FileCopy: FileDocument {
  static let readableContentTypes = [UTType.data]
  let file: OpenedFile

  init(_ file: OpenedFile) { self.file = file }
  init(configuration: ReadConfiguration) throws { throw CocoaError(.featureUnsupported) }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: file.data) }

  var type: UTType { UTType(filenameExtension: (file.name as NSString).pathExtension) ?? .data }
}

extension View {
  func savesFile(_ file: Binding<OpenedFile?>, failed: @escaping (String) -> Void) -> some View {
    fileExporter(isPresented: Binding(get: { file.wrappedValue != nil }, set: { if !$0 { file.wrappedValue = nil } }),
                 document: file.wrappedValue.map(FileCopy.init), contentType: file.wrappedValue.map { FileCopy($0).type } ?? .data,
                 defaultFilename: file.wrappedValue?.name) { result in
      if case .failure(let error) = result { failed(error.localizedDescription) }
    }
  }

  func previewsFile(_ url: Binding<URL?>) -> some View {
    quickLookPreview(url)
      .onChange(of: url.wrappedValue) { old, now in if let old, old != now { OpenedFiles.remove(old.deletingLastPathComponent()) } }
  }
}

import BotroomCore
import BotroomDesign
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import AVFoundation
import PhotosUI
#endif

struct AttachmentButton: View {
  let attachments: DraftAttachments
  let model: ConversationModelOverride?
  let chooseModel: () -> Void
  var showFiles: (() -> Void)? = nil
  var addRequest = 0
  var flow: ((ComposerFlow) -> Void)?
  @State private var choosingFile = false
  #if os(iOS)
  @State private var choosingPhoto = false
  @State private var photos: [PhotosPickerItem] = []
  @State private var takingPhoto = false
  @State private var cameraRefused = false
  @Environment(\.openURL) private var openURL
  #endif

  private var full: Bool { attachments.room == 0 }
  private var held: String? { full ? Copy.attachmentProblem(.tooMany) : nil }

  var body: some View {
    control
      .accessibilityLabel(Copy.attach)
      .accessibilityIdentifier("composer.attach")
      .onChange(of: addRequest) { choosingFile = true }
      .fileImporter(isPresented: $choosingFile, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
        switch result {
        case .success(let urls): Task { await attachments.add(sources: urls.map(PickedSource.file)) }
        case .failure: attachments.report(.unreadable(name: "That file"))
        }
      }
      #if os(iOS)
      .photosPicker(isPresented: $choosingPhoto, selection: $photos, maxSelectionCount: max(1, attachments.room), matching: .images, preferredItemEncoding: .current)
      .onChange(of: photos) { _, picked in
        guard !picked.isEmpty else { return }
        photos = []
        Task { await attachments.add(sources: picked.map(PickedSource.photo)) }
      }
      .fullScreenCover(isPresented: $takingPhoto) {
        CameraPicker { data in
          takingPhoto = false
          if let data { Task { await attachments.add([PickedFile(name: Copy.cameraPhotoName, data: data, origin: .photo)]) } }
        }
        .ignoresSafeArea()
      }
      .alert(Copy.cameraOff, isPresented: $cameraRefused) {
        Button(Copy.openSettings) { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }
        Button(Copy.cancel, role: .cancel) {}
      } message: { Text(Copy.cameraOffDetail) }
      #endif
  }

  private var label: some View {
    Image(systemName: "plus").font(.system(size: 17, weight: .medium))
      .foregroundStyle(Palette.foreground)
      .frame(width: 36, height: 36)
      .tactileHover(in: Circle(), opacity: 0.78)
      .frame(width: 44, height: 44).contentShape(Rectangle())
  }

  private var control: some View {
    Menu {
      Section {
        #if os(iOS)
        Button(Copy.attachPhoto, systemImage: "photo.on.rectangle") { choosingPhoto = true }.accessibilityIdentifier("composer.attach.photo")
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
          Button(Copy.takePhoto, systemImage: "camera") { openCamera() }.accessibilityIdentifier("composer.attach.camera")
        }
        #endif
        Button(Copy.chooseFile, systemImage: "folder") { choosingFile = true }.accessibilityIdentifier("composer.attach.file")
      } header: {
        if let held { Text(held) }
      }
      .disabled(held != nil)
      Section {
        if let showFiles { Button("Files & retention…", systemImage: "doc.text", action: showFiles).accessibilityIdentifier("composer.files") }
        Button(action: chooseModel) {
          Label("Model for this chat…", systemImage: "slider.horizontal.3")
          if let model { Text("\(model.name), changed for this chat") }
        }
        .accessibilityIdentifier("conversation.chooseModel")
      }
      if let flow { ComposerFlowItems(choose: flow) }
    } label: { label }
    .menuOrder(.fixed)
    .menuStyle(.button)
    .buttonStyle(.plain)
    .menuIndicator(.hidden)
    .fixedSize()
    .help(Copy.attach)
  }

  #if os(iOS)
  private func openCamera() {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .denied, .restricted: cameraRefused = true
    default: takingPhoto = true
    }
  }
  #endif
}

enum PickedSource {
  nonisolated static func file(_ url: URL) -> AttachmentSource {
    {
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      return PickedFile.result(url)
    }
  }

  #if os(iOS)
  nonisolated static func photo(_ item: PhotosPickerItem) -> AttachmentSource {
    {
      guard let picked = try? await item.loadTransferable(type: PickedPhoto.self) else { return .failure(.unreadable(name: "That photo")) }
      return picked.result
    }
  }
  #endif
}

#if os(iOS)
nonisolated struct PickedPhoto: Transferable {
  let result: Result<PickedFile, AttachmentProblem>

  static var transferRepresentation: some TransferRepresentation {
    FileRepresentation(importedContentType: .image) { received in
      PickedPhoto(result: PickedFile.result(received.file, origin: .photo))
    }
  }
}

struct CameraPicker: UIViewControllerRepresentable {
  let done: (Data?) -> Void

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.delegate = context.coordinator
    return picker
  }

  func updateUIViewController(_ picker: UIImagePickerController, context: Context) { context.coordinator.done = done }

  func makeCoordinator() -> Coordinator { Coordinator(done: done) }

  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    var done: (Data?) -> Void
    init(done: @escaping (Data?) -> Void) { self.done = done }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
      done((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.9))
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { done(nil) }
  }
}
#endif

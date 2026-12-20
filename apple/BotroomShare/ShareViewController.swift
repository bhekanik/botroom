import Foundation
import ImageIO
import Intents
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import UIKit
typealias PlatformViewController = UIViewController
typealias PlatformHostingController = UIHostingController
#else
import AppKit
typealias PlatformViewController = NSViewController
typealias PlatformHostingController = NSHostingController
#endif

@MainActor
final class ShareViewController: PlatformViewController {
  private var state = ShareDraftModel()

  override func viewDidLoad() {
    super.viewDidLoad()
    state.loadInitial(from: extensionContext)
    let root = ShareExtensionView(
      model: state,
      onCancel: { [weak self] in
        self?.state.discard()
        self?.extensionContext?.cancelRequest(withError: NSError(domain: "xyz.planetaryescape.Botroom.share", code: 0))
      },
      onSend: { [weak self] in
        self?.submitShare()
      }
    )
    let hosting = PlatformHostingController(rootView: root)
    addChild(hosting)
    hosting.view.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(hosting.view)
    NSLayoutConstraint.activate([
      hosting.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      hosting.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      hosting.view.topAnchor.constraint(equalTo: view.topAnchor),
      hosting.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    #if os(iOS)
    hosting.didMove(toParent: self)
    #else
    preferredContentSize = NSSize(width: 460, height: 390)
    #endif
  }

  private func submitShare() {
    guard let drop = state.buildDrop() else { return }
    guard SharedDropStore.enqueue(drop) else {
      state.errorMessage = "Could not save this share for Botroom. Try again."
      return
    }
    if let bot = state.selectedBot {
      donateShareIntent(bot: bot)
    }
    state.queued = true
    extensionContext?.completeRequest(returningItems: nil)
  }

  private func donateShareIntent(bot: SharedBotSummary) {
    let recipient = INPerson(
      personHandle: INPersonHandle(value: bot.id, type: .unknown),
      nameComponents: nil,
      displayName: bot.name,
      image: nil,
      contactIdentifier: nil,
      customIdentifier: bot.id
    )
    let intent = INSendMessageIntent(
      recipients: [recipient],
      outgoingMessageType: .outgoingMessageText,
      content: nil,
      speakableGroupName: nil,
      conversationIdentifier: bot.id,
      serviceName: "Botroom",
      sender: nil,
      attachments: nil
    )
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .outgoing
    interaction.donate(completion: nil)
  }
}

struct SharePreviewAttachment: Identifiable {
  let id: String
  let attachment: SharedDropAttachment
  let byteCount: Int
  let thumbnail: CGImage?

  var formattedSize: String {
    ByteCountFormatter.string(fromByteCount: Int64(byteCount), countStyle: .file)
  }

  var iconName: String {
    if attachment.mimeType.hasPrefix("image/") { return "photo" }
    if attachment.mimeType == "application/pdf" { return "doc.richtext" }
    if attachment.mimeType.hasPrefix("text/") { return "doc.plaintext" }
    return "doc"
  }
}

@MainActor
@Observable
final class ShareDraftModel {
  private(set) var incomplete = false
  private var partition: String?
  private var cancelled = false
  var queued = false
  var bots: [SharedBotSummary] = []
  var botSearch = ""
  var selectedBotId: String?
  var note = ""
  var sharedText = ""
  var sharedURL: String?
  var previews: [SharePreviewAttachment] = []
  var loading = true
  var errorMessage: String?

  var filteredBots: [SharedBotSummary] {
    let query = botSearch.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !query.isEmpty else { return bots }
    return bots.filter { $0.name.localizedCaseInsensitiveContains(query) }
  }

  var selectedBot: SharedBotSummary? {
    bots.first(where: { $0.id == selectedBotId })
  }

  func removeAttachment(id: String) {
    if let index = previews.firstIndex(where: { $0.id == id }) {
      let removed = previews.remove(at: index)
      try? FileManager.default.removeItem(at: SharedDropStore.attachmentURL(for: removed.attachment))
    }
  }

  func discard() {
    guard !queued else { return }
    cancelled = true
    for id in previews.map(\.id) { removeAttachment(id: id) }
  }

  func loadInitial(from context: NSExtensionContext?) {
    let snapshot = BotroomSharedSnapshot.load()
    guard snapshot.signedIn, let partition = snapshot.partition, !snapshot.bots.isEmpty else {
      loading = false
      return
    }
    self.partition = partition
    bots = snapshot.bots.sorted { a, b in
      if a.pinned != b.pinned { return a.pinned }
      return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }
    #if os(iOS)
    if let intent = context?.intent as? INSendMessageIntent {
      let targetId = intent.conversationIdentifier ?? intent.recipients?.first?.customIdentifier
      if let targetId, bots.contains(where: { $0.id == targetId }) {
        selectedBotId = targetId
      }
    }
    #endif
    if selectedBotId == nil {
      selectedBotId = bots.first?.id
    }
    guard let items = context?.inputItems as? [NSExtensionItem] else {
      loading = false
      return
    }
    let providers = items.flatMap { $0.attachments ?? [] }
    guard !providers.isEmpty else {
      loading = false
      return
    }
    Task {
      for provider in providers {
        guard !cancelled else { break }
        await extract(provider)
        if errorMessage != nil { break }
      }
      if errorMessage == nil, previews.isEmpty, sharedText.isEmpty, sharedURL == nil {
        errorMessage = "Botroom couldn’t read this item. Try sharing it as a file."
      }
      incomplete = errorMessage != nil
      if cancelled { discard() }
      loading = false
    }
  }

  func buildDrop() -> SharedDropItem? {
    let cleanNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanShared = sharedText.trimmingCharacters(in: .whitespacesAndNewlines)
    let mergedText: String
    if !cleanNote.isEmpty && !cleanShared.isEmpty {
      mergedText = "\(cleanNote)\n\n\(cleanShared)"
    } else if !cleanNote.isEmpty {
      mergedText = cleanNote
    } else {
      mergedText = cleanShared
    }
    let attachments = previews.map(\.attachment)
    guard !mergedText.isEmpty || sharedURL != nil || !attachments.isEmpty else { return nil }
    guard !queued, !cancelled, !loading, !incomplete, previews.count <= SharedDropStore.maxAttachments, let bot = selectedBot, let partition else { return nil }
    let current = BotroomSharedSnapshot.load()
    guard current.signedIn, current.partition == partition, current.bots.contains(where: { $0.id == bot.id }) else {
      errorMessage = "The account or bot changed. Open Botroom and share this item again."
      return nil
    }
    return SharedDropItem(
      partition: partition,
      botId: bot.id,
      botName: bot.name,
      chatId: bot.chatId,
      text: mergedText,
      url: sharedURL,
      attachments: attachments
    )
  }

  private func extract(_ provider: NSItemProvider) async {
    if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      if let url = await loadURL(provider) {
        if url.isFileURL {
          saveFile(url)
        } else if sharedURL == nil {
          sharedURL = url.absoluteString
        } else if sharedURL != url.absoluteString {
          errorMessage = "Share one link at a time."
        }
        return
      }
    }
    let hasImage = provider.hasItemConformingToTypeIdentifier(UTType.image.identifier)
    let hasPDF = provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
    if hasImage {
      if let preview = await loadImageAttachment(provider) {
        previews.append(preview)
        return
      }
    }
    if hasPDF {
      if let preview = await loadFileOrData(provider, type: .pdf, defaultName: "document.pdf", mime: "application/pdf") {
        previews.append(preview)
        return
      }
    }
    if hasImage || hasPDF {
      if errorMessage == nil { errorMessage = "Botroom couldn’t read the attachment. Try sharing it again." }
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      if let text = await loadString(provider), !text.isEmpty {
        if sharedText.isEmpty {
          sharedText = text
        } else {
          sharedText += "\n\(text)"
        }
        return
      }
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
      if let url = await loadURL(provider), url.isFileURL {
        saveFile(url)
      } else {
        errorMessage = "Botroom couldn’t read the file. Try sharing it again."
      }
    }
  }

  private func saveFile(_ url: URL) {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    let data: Data
    do {
      data = try SharedDropStore.readFile(at: url)
    } catch SharedDropStore.FileProblem.tooLarge {
      errorMessage = "\(url.lastPathComponent) is over the 25 MB limit."
      return
    } catch {
      errorMessage = "Could not read \(url.lastPathComponent)."
      return
    }
    let fileName = url.lastPathComponent.isEmpty ? "shared-file" : url.lastPathComponent
    let utType = UTType(filenameExtension: url.pathExtension)
    let mime = utType?.preferredMIMEType ?? "application/octet-stream"
    if let saved = SharedDropStore.saveAttachmentData(data, fileName: fileName, mimeType: mime) {
      let thumb = mime.hasPrefix("image/") ? Self.makeThumbnail(from: data) : nil
      previews.append(SharePreviewAttachment(id: saved.storedName, attachment: saved, byteCount: data.count, thumbnail: thumb))
    } else {
      errorMessage = "Could not stage \(fileName)."
    }
  }

  private func loadImageAttachment(_ provider: NSItemProvider) async -> SharePreviewAttachment? {
    if let fromFile = await loadFileOrData(provider, type: .image, defaultName: "shared-image.png", mime: "image/png") {
      return fromFile
    }
    guard errorMessage == nil else { return nil }
    #if os(iOS)
    let data: Data? = await withCheckedContinuation { continuation in
      provider.loadItem(forTypeIdentifier: UTType.image.identifier, options: nil) { item, _ in
        if let image = item as? UIImage {
          continuation.resume(returning: image.jpegData(compressionQuality: 0.88) ?? image.pngData())
        } else if let raw = item as? Data {
          continuation.resume(returning: raw)
        } else {
          continuation.resume(returning: nil)
        }
      }
    }
    guard let data, !data.isEmpty else { return nil }
    guard data.count <= SharedDropStore.maxFileBytes else {
      errorMessage = "The image is over the 25 MB limit."
      return nil
    }
    guard let saved = SharedDropStore.saveAttachmentData(data, fileName: "shared-image.jpg", mimeType: "image/jpeg") else {
      errorMessage = "Could not stage shared image."
      return nil
    }
    return SharePreviewAttachment(id: saved.storedName, attachment: saved, byteCount: data.count, thumbnail: Self.makeThumbnail(from: data))
    #else
    return nil
    #endif
  }

  private func loadURL(_ provider: NSItemProvider) async -> URL? {
    await withCheckedContinuation { continuation in
      provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
        if let url = item as? URL {
          continuation.resume(returning: url)
        } else if let str = item as? String, let url = URL(string: str) {
          continuation.resume(returning: url)
        } else {
          continuation.resume(returning: nil)
        }
      }
    }
  }

  private func loadString(_ provider: NSItemProvider) async -> String? {
    await withCheckedContinuation { continuation in
      provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
        continuation.resume(returning: item as? String)
      }
    }
  }

  private func loadFileOrData(
    _ provider: NSItemProvider,
    type: UTType,
    defaultName: String,
    mime: String
  ) async -> SharePreviewAttachment? {
    let loaded: (data: Data, name: String, mime: String, tooLarge: Bool)? = await withCheckedContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
        guard let url else {
          continuation.resume(returning: nil)
          return
        }
        let name = url.lastPathComponent.isEmpty ? defaultName : url.lastPathComponent
        let data: Data
        do {
          data = try SharedDropStore.readFile(at: url)
        } catch SharedDropStore.FileProblem.tooLarge {
          continuation.resume(returning: (Data(), name, mime, true))
          return
        } catch {
          continuation.resume(returning: nil)
          return
        }
        let resolvedMime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? mime
        continuation.resume(returning: (data, name, resolvedMime, false))
      }
    }
    guard let loaded else { return nil }
    if loaded.tooLarge {
      errorMessage = "\(loaded.name) is over the 25 MB limit."
      return nil
    }
    guard let saved = SharedDropStore.saveAttachmentData(loaded.data, fileName: loaded.name, mimeType: loaded.mime) else {
      errorMessage = "Could not stage \(loaded.name)."
      return nil
    }
    let thumb = loaded.mime.hasPrefix("image/") ? Self.makeThumbnail(from: loaded.data) : nil
    return SharePreviewAttachment(id: saved.storedName, attachment: saved, byteCount: loaded.data.count, thumbnail: thumb)
  }

  private nonisolated static func makeThumbnail(from data: Data) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: 160,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }
}

private struct ShareExtensionView: View {
  @Bindable var model: ShareDraftModel
  let onCancel: () -> Void
  let onSend: () -> Void
  @FocusState private var noteFocused: Bool

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          VStack(alignment: .leading, spacing: 8) {
            Text("Send to bot")
              .font(.caption.weight(.semibold))
              .foregroundStyle(.secondary)
            if model.bots.count > 6 {
              TextField("Filter bots…", text: $model.botSearch)
                .textFieldStyle(.roundedBorder)
                .accessibilityLabel("Filter bots")
            }
            if model.bots.isEmpty {
              Text("Open Botroom and choose a bot before sharing.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            } else {
              ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                  ForEach(model.filteredBots) { bot in
                    Button {
                      model.selectedBotId = bot.id
                    } label: {
                      HStack(spacing: 5) {
                        if bot.pinned {
                          Image(systemName: "pin.fill")
                            .font(.caption2)
                            .accessibilityHidden(true)
                        }
                        Text(bot.name)
                          .font(.subheadline.weight(.medium))
                      }
                      .padding(.horizontal, 12)
                      .padding(.vertical, 7)
                      .background(
                        model.selectedBot?.id == bot.id ? Color.accentColor : Color.secondary.opacity(0.14),
                        in: Capsule()
                      )
                      .foregroundStyle(model.selectedBot?.id == bot.id ? .white : .primary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Send to \(bot.name)")
                    .accessibilityAddTraits(model.selectedBot?.id == bot.id ? [.isSelected] : [])
                  }
                }
              }
            }
          }

          if let bot = model.selectedBot {
            Text("Open Botroom after you queue this item. It will go to \(bot.name) when the app is active.")
              .font(.footnote)
              .foregroundStyle(.secondary)
              .fixedSize(horizontal: false, vertical: true)
          }

          if model.loading {
            HStack(spacing: 8) {
              ProgressView()
                .controlSize(.small)
              Text("Preparing shared item…")
                .font(.caption)
                .foregroundStyle(.secondary)
            }
          }

          if model.previews.count > SharedDropStore.maxAttachments {
            Text("Choose up to four files. Remove a file to continue.").foregroundStyle(.red)
          }
          if let error = model.errorMessage {
            Label(error, systemImage: "exclamationmark.triangle.fill")
              .font(.caption)
              .foregroundStyle(.orange)
              .padding(10)
              .frame(maxWidth: .infinity, alignment: .leading)
              .background(.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
          }

          if let url = model.sharedURL {
            HStack(alignment: .top, spacing: 8) {
              Label(url, systemImage: "link")
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(2)
              Spacer(minLength: 4)
              Button {
                model.sharedURL = nil
              } label: {
                Image(systemName: "xmark.circle.fill")
                  .foregroundStyle(.secondary)
              }
              .buttonStyle(.plain)
              .accessibilityLabel("Remove link")
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
          }

          if !model.sharedText.isEmpty {
            Text(model.sharedText)
              .font(.caption)
              .foregroundStyle(.secondary)
              .lineLimit(3)
              .padding(10)
              .frame(maxWidth: .infinity, alignment: .leading)
              .background(.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
          }

          if !model.previews.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
              HStack(spacing: 10) {
                ForEach(model.previews) { item in
                  HStack(spacing: 8) {
                    if let cgImage = item.thumbnail {
                      Image(decorative: cgImage, scale: 1)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 40, height: 40)
                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    } else {
                      Image(systemName: item.iconName)
                        .font(.title3)
                        .foregroundStyle(.secondary)
                        .frame(width: 32, height: 32)
                        .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                      Text(item.attachment.fileName)
                        .font(.caption.weight(.medium))
                        .lineLimit(1)
                      Text(item.formattedSize)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: 120, alignment: .leading)
                    Button {
                      model.removeAttachment(id: item.id)
                    } label: {
                      Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove \(item.attachment.fileName)")
                  }
                  .padding(8)
                  .background(.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
              }
            }
          }

          TextField("Add an instruction (optional)…", text: $model.note, axis: .vertical)
            .textFieldStyle(.roundedBorder)
            .lineLimit(2...5)
            .focused($noteFocused)
            .accessibilityLabel("Instruction for bot")
        }
        .padding(16)
      }
      .navigationTitle("Share to Botroom")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .onAppear { noteFocused = true }
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", action: onCancel)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Queue", action: onSend)
            .disabled(model.loading || model.queued || model.incomplete || model.previews.count > SharedDropStore.maxAttachments || model.selectedBot == nil || (model.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && model.sharedText.isEmpty && model.sharedURL == nil && model.previews.isEmpty))
        }
      }
    }
  }
}

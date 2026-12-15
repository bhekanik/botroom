#if os(macOS)
import AppKit
import BotroomCore
import SwiftUI
import UniformTypeIdentifiers

enum PastedAttachments {
  static func sources(_ pasteboard: NSPasteboard) -> [AttachmentSource] {
    if let files = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !files.isEmpty {
      return files.map(PickedSource.file)
    }
    guard pasteboard.string(forType: .string)?.isEmpty ?? true else { return [] }
    return image(pasteboard).map { file in [{ .success(file) }] } ?? []
  }

  static func image(_ pasteboard: NSPasteboard) -> PickedFile? {
    for (type, name) in [(NSPasteboard.PasteboardType.png, "Pasted photo.png"), (.init(UTType.jpeg.identifier), "Pasted photo.jpg")] {
      if let data = pasteboard.data(forType: type) { return PickedFile(name: name, data: data, origin: .photo) }
    }
    guard let tiff = pasteboard.data(forType: .tiff), let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return nil }
    return PickedFile(name: "Pasted photo.png", data: png, origin: .photo)
  }
}

struct MacAttachmentInput: NSViewRepresentable {
  let attachments: DraftAttachments
  let enabled: Bool
  let acceptsPaste: Bool
  @Binding var targeted: Bool

  func makeNSView(context: Context) -> MacAttachmentTarget { MacAttachmentTarget() }

  func updateNSView(_ view: MacAttachmentTarget, context: Context) {
    view.enabled = enabled
    view.acceptsPaste = acceptsPaste
    view.add = { sources in Task { await attachments.add(sources: sources) } }
    view.report = { attachments.report($0) }
    view.setTargeted = { targeted = $0 }
  }

  static func dismantleNSView(_ view: MacAttachmentTarget, coordinator: ()) { view.stopWatching() }
}

final class MacAttachmentTarget: NSView {
  var enabled = true
  var acceptsPaste = false
  var add: ([AttachmentSource]) -> Void = { _ in }
  var report: (AttachmentProblem) -> Void = { _ in }
  var setTargeted: (Bool) -> Void = { _ in }
  private var monitor: Any?
  private let promises = OperationQueue()

  override init(frame: NSRect) {
    super.init(frame: frame)
    registerForDraggedTypes([.fileURL, .png, .tiff] + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) })
  }

  required init?(coder: NSCoder) { nil }

  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    stopWatching()
    guard window != nil else { return }
    monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self, self.isPaste(event), self.paste(.general) else { return event }
      return nil
    }
  }

  func stopWatching() {
    if let monitor { NSEvent.removeMonitor(monitor) }
    monitor = nil
  }

  private func isPaste(_ event: NSEvent) -> Bool {
    event.window === window && acceptsPaste
      && event.modifierFlags.intersection([.command, .shift, .option, .control]) == .command
      && event.charactersIgnoringModifiers?.lowercased() == "v"
  }

  func paste(_ pasteboard: NSPasteboard) -> Bool {
    let sources = PastedAttachments.sources(pasteboard)
    guard enabled, !sources.isEmpty else { return false }
    add(sources)
    return true
  }

  override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation {
    guard enabled, accepts(sender.draggingPasteboard) else { return [] }
    setTargeted(true)
    return .copy
  }

  override func draggingUpdated(_ sender: any NSDraggingInfo) -> NSDragOperation {
    enabled && accepts(sender.draggingPasteboard) ? .copy : []
  }

  override func draggingExited(_ sender: (any NSDraggingInfo)?) { setTargeted(false) }
  override func draggingEnded(_ sender: any NSDraggingInfo) { setTargeted(false) }

  override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
    setTargeted(false)
    guard enabled else { return false }
    let pasteboard = sender.draggingPasteboard
    if let files = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !files.isEmpty {
      add(files.map(PickedSource.file))
      return true
    }
    if let promised = pasteboard.readObjects(forClasses: [NSFilePromiseReceiver.self]) as? [NSFilePromiseReceiver], !promised.isEmpty {
      add(promised.map(promise))
      return true
    }
    guard let image = PastedAttachments.image(pasteboard) else { return false }
    add([{ .success(image) }])
    return true
  }

  private func accepts(_ pasteboard: NSPasteboard) -> Bool {
    pasteboard.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
      || pasteboard.canReadObject(forClasses: [NSFilePromiseReceiver.self])
      || pasteboard.availableType(from: [.png, .tiff]) != nil
  }

  private func promise(_ receiver: NSFilePromiseReceiver) -> AttachmentSource {
    let folder = FileManager.default.temporaryDirectory.appending(path: "botroom-drop-\(UUID().uuidString)", directoryHint: .isDirectory)
    let arrival = PromisedFile()
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      receiver.receivePromisedFiles(atDestination: folder, options: [:], operationQueue: promises) { url, error in
        arrival.finish(error == nil ? url : nil)
      }
    } catch { arrival.finish(nil) }
    return {
      defer { try? FileManager.default.removeItem(at: folder) }
      guard let url = await arrival.url() else { return .failure(.unreadable(name: "That file")) }
      return PickedFile.result(url, origin: .photo)
    }
  }
}

private nonisolated final class PromisedFile: @unchecked Sendable {
  private let lock = NSLock()
  private var result: URL??
  private var waiting: CheckedContinuation<URL?, Never>?

  func finish(_ url: URL?) {
    let resume = lock.withLock { () -> CheckedContinuation<URL?, Never>? in
      guard result == nil else { return nil }
      result = .some(url)
      defer { waiting = nil }
      return waiting
    }
    resume?.resume(returning: url)
  }

  func url() async -> URL? {
    await withCheckedContinuation { continuation in
      let ready = lock.withLock { () -> URL?? in
        if result == nil { waiting = continuation }
        return result
      }
      if let ready { continuation.resume(returning: ready) }
    }
  }
}
#endif

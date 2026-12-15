#if os(macOS)
import AppKit
import Foundation
import Testing
@testable import BotroomCore
@testable import BotroomFeatures

@MainActor private final class Drag: NSObject, @MainActor NSDraggingInfo {
  let draggingPasteboard: NSPasteboard
  init(_ pasteboard: NSPasteboard) { draggingPasteboard = pasteboard }
  var draggingDestinationWindow: NSWindow? { nil }
  var draggingSourceOperationMask: NSDragOperation { .copy }
  var draggingLocation: NSPoint { .zero }
  var draggedImageLocation: NSPoint { .zero }
  var draggedImage: NSImage? { nil }
  var draggingSource: Any? { nil }
  var draggingSequenceNumber: Int { 1 }
  var draggingFormation: NSDraggingFormation = .default
  var animatesToDestination = false
  var numberOfValidItemsForDrop = 1
  var springLoadingHighlight: NSSpringLoadingHighlight { .none }
  func slideDraggedImage(to screenPoint: NSPoint) {}
  func enumerateDraggingItems(options: NSDraggingItemEnumerationOptions, for view: NSView?, classes: [AnyClass],
                              searchOptions: [NSPasteboard.ReadingOptionKey: Any], using block: (NSDraggingItem, Int, UnsafeMutablePointer<ObjCBool>) -> Void) {}
  func resetSpringLoading() {}
}

@MainActor @Suite struct MacAttachmentInputTests {
  private func pasteboard() -> NSPasteboard {
    let board = NSPasteboard(name: .init("attachments-\(UUID().uuidString)"))
    board.clearContents()
    return board
  }

  private func png() throws -> Data {
    let rep = try #require(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 8, pixelsHigh: 8, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    return try #require(rep.representation(using: .png, properties: [:]))
  }

  private func files(_ target: MacAttachmentTarget, _ act: (MacAttachmentTarget) -> Bool) async -> (Bool, [Result<PickedFile, AttachmentProblem>]) {
    var added: [AttachmentSource] = []
    target.add = { added = $0 }
    let accepted = act(target)
    var results: [Result<PickedFile, AttachmentProblem>] = []
    for source in added { results.append(await source()) }
    return (accepted, results)
  }

  private func file(_ name: String) throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appending(path: name)
    try Data("hello".utf8).write(to: url)
    return url
  }

  @Test func aDroppedFileIsAttachedAndTheRingClears() async throws {
    let board = pasteboard()
    let url = try file("note.txt")
    #expect(board.writeObjects([url as NSURL]))
    let target = MacAttachmentTarget()
    var ring: [Bool] = []
    target.setTargeted = { ring.append($0) }
    #expect(target.draggingEntered(Drag(board)) == .copy)
    let (accepted, results) = await files(target) { $0.performDragOperation(Drag(board)) }
    #expect(accepted)
    #expect(try results.map { try $0.get().name } == ["note.txt"])
    #expect(ring == [true, false])
  }

  @Test func wordsAreNeitherDroppedNorPastedAsFiles() async throws {
    let board = pasteboard()
    board.setString("just words", forType: .string)
    let target = MacAttachmentTarget()
    #expect(target.draggingEntered(Drag(board)) == [])
    #expect(!target.paste(board))
    board.clearContents()
    board.setString("A\tB", forType: .string)
    board.setData(try png(), forType: .png)
    #expect(!target.paste(board), "A spreadsheet selection carries a picture of itself; its words are what was copied.")
  }

  @Test func aPastedPictureAndAFileFromFinderAreAttached() async throws {
    let picture = pasteboard()
    picture.setData(try png(), forType: .png)
    let target = MacAttachmentTarget()
    let (pasted, results) = await files(target) { $0.paste(picture) }
    #expect(pasted)
    #expect(try results.map { try $0.get().name } == ["Pasted photo.png"])
    let finder = pasteboard()
    let url = try file("lease.pdf")
    #expect(finder.writeObjects([url as NSURL]))
    finder.addTypes([.string], owner: nil)
    finder.setString("lease.pdf", forType: .string)
    let (fromFinder, found) = await files(target) { $0.paste(finder) }
    #expect(fromFinder)
    #expect(try found.map { try $0.get().name } == ["lease.pdf"])
  }

  @Test func aWorkingBotTakesNoFiles() throws {
    let board = pasteboard()
    let url = try file("note.txt")
    #expect(board.writeObjects([url as NSURL]))
    let target = MacAttachmentTarget()
    target.enabled = false
    #expect(target.draggingEntered(Drag(board)) == [])
    #expect(!target.performDragOperation(Drag(board)))
    #expect(!target.paste(board))
  }

  @Test func theTargetTakesDragsButNeverClicks() {
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 200, height: 100), styleMask: [.titled], backing: .buffered, defer: false)
    let content = NSView(frame: NSRect(x: 0, y: 0, width: 200, height: 100))
    let field = NSTextView(frame: content.bounds)
    let target = MacAttachmentTarget(frame: content.bounds)
    content.addSubview(field)
    content.addSubview(target)
    window.contentView = content
    #expect(content.hitTest(NSPoint(x: 50, y: 50)) === field)
    #expect(target.registeredDraggedTypes.contains(.fileURL))
    window.contentView = nil
  }
}
#endif

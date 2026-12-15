import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore

enum AttachmentFixture {
  static func photo(_ type: UTType, width: Int = 64, height: Int = 48, noise: Bool = false, alpha: Bool = false) throws -> Data {
    let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
    let info = alpha ? CGImageAlphaInfo.premultipliedLast : CGImageAlphaInfo.noneSkipLast
    let context = try #require(CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info.rawValue))
    if !alpha {
      context.setFillColor(CGColor(red: 0.2, green: 0.6, blue: 0.4, alpha: 1))
      context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    }
    if noise, let bytes = context.data {
      var state: UInt64 = 88172645463325252
      let words = bytes.bindMemory(to: UInt32.self, capacity: context.bytesPerRow * height / 4)
      for index in 0..<(context.bytesPerRow * height / 4) {
        state ^= state << 13; state ^= state >> 7; state ^= state << 17
        words[index] = UInt32(truncatingIfNeeded: state)
      }
    }
    let image = try #require(context.makeImage())
    let data = NSMutableData()
    let destination = try #require(CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
    return data as Data
  }

  static func size(_ data: Data) throws -> (width: Int, height: Int, type: String) {
    let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
    let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
    return (image.width, image.height, try #require(CGImageSourceGetType(source)) as String)
  }
}

@Suite struct AttachmentPreparerTests {
  private func refusal(_ name: String, _ data: Data, origin: PickedFile.Origin = .file) -> AttachmentProblem? {
    do throws(AttachmentProblem) { _ = try AttachmentPreparer.prepare(PickedFile(name: name, data: data, origin: origin)); return nil } catch { return error }
  }

  @Test func aPhotoWithinTheLimitsGoesByteForByte() throws {
    for (type, name, mime) in [(UTType.png, "shot.png", "image/png"), (.jpeg, "beach.JPG", "image/jpeg")] {
      let data = try AttachmentFixture.photo(type)
      let prepared = try AttachmentPreparer.prepare(PickedFile(name: name, data: data, origin: .file))
      #expect(prepared == PreparedAttachment(name: name, mime: mime, data: data, resized: false))
    }
  }

  @Test func heicBecomesJPEGWithItsSizeAndName() throws {
    let prepared = try AttachmentPreparer.prepare(PickedFile(name: "IMG_0111.HEIC", data: try AttachmentFixture.photo(.heic), origin: .photo))
    let size = try AttachmentFixture.size(prepared.data)
    #expect(prepared.name == "IMG_0111.jpg")
    #expect(prepared.mime == "image/jpeg")
    #expect(!prepared.resized)
    #expect(size == (64, 48, UTType.jpeg.identifier))
    #expect(prepared.data.suffix(2) == Data([0xFF, 0xD9]))
  }

  @Test func aPhotoOverThePixelLimitIsResizedAndSaysSo() throws {
    let prepared = try AttachmentPreparer.prepare(PickedFile(name: "wide.png", data: try AttachmentFixture.photo(.png, width: 5000, height: 4000), origin: .file))
    let size = try AttachmentFixture.size(prepared.data)
    #expect(prepared.resized)
    #expect(prepared.name == "wide.jpg")
    #expect(size.width * size.height <= AttachmentLimits.photoPixels)
    #expect(size.width * size.height > AttachmentLimits.photoPixels * 9 / 10)
  }

  @Test func aPhotoOverTheByteLimitIsRecompressedAndSaysSo() throws {
    let data = try AttachmentFixture.photo(.png, width: 2400, height: 1800, noise: true)
    try #require(data.count > AttachmentLimits.photoBytes)
    let prepared = try AttachmentPreparer.prepare(PickedFile(name: "noise.png", data: data, origin: .file))
    #expect(prepared.resized)
    #expect(prepared.data.count <= AttachmentLimits.photoBytes)
    #expect(prepared.mime == "image/jpeg")
  }

  @Test func aPhotoSourceConvertsOtherImageTypesAndAFileKeepsThem() throws {
    let tiff = try AttachmentFixture.photo(.tiff, alpha: true)
    let photo = try AttachmentPreparer.prepare(PickedFile(name: "scan.tiff", data: tiff, origin: .photo))
    #expect(photo.mime == "image/jpeg")
    #expect(photo.name == "scan.jpg")
    let file = try AttachmentPreparer.prepare(PickedFile(name: "scan.tiff", data: tiff, origin: .file))
    #expect(file == PreparedAttachment(name: "scan.tiff", mime: "image/tiff", data: tiff, resized: false))
  }

  @Test func theNameFollowsTheBytes() throws {
    let png = try AttachmentFixture.photo(.png)
    #expect(try AttachmentPreparer.prepare(PickedFile(name: "really-a-png.jpg", data: png, origin: .file)).name == "really-a-png.png")
    #expect(try AttachmentPreparer.prepare(PickedFile(name: "v1.2 plan", data: png, origin: .file)).name == "v1.2 plan.png")
    #expect(try AttachmentPreparer.prepare(PickedFile(name: "a/b\\c\n.png", data: png, origin: .file)).name == "abc.png")
    let long = try AttachmentPreparer.prepare(PickedFile(name: String(repeating: "é", count: 300) + ".png", data: png, origin: .file)).name
    #expect(long.utf16.count == AttachmentLimits.nameLength)
    #expect(long.hasSuffix(".png"))
  }

  @Test func plainTextIsUTF8AndSmall() throws {
    let text = Data("Plan\n\tone – two".utf8)
    #expect(try AttachmentPreparer.prepare(PickedFile(name: "plan.txt", data: text, origin: .file)) == PreparedAttachment(name: "plan.txt", mime: "text/plain", data: text, resized: false))
    #expect(refusal("plan.txt", Data(count: 0)) == .empty(name: "plan.txt"))
    #expect(refusal("plan.txt", Data([0xC3, 0x28])) == .notPlainText(name: "plan.txt"))
    #expect(refusal("plan.txt", Data([0x41, 0x00])) == .notPlainText(name: "plan.txt"))
    #expect(refusal("plan.txt", Data(repeating: 0x41, count: AttachmentLimits.textBytes + 1)) == .textTooLarge(name: "plan.txt"))
  }

  @Test func otherFilesGoUnchangedUpToTheirLimit() throws {
    let bytes = Data("%PDF-1.7 made up".utf8)
    #expect(try AttachmentPreparer.prepare(PickedFile(name: "lease.pdf", data: bytes, origin: .file)).mime == "application/pdf")
    #expect(try AttachmentPreparer.prepare(PickedFile(name: "README", data: bytes, origin: .file)).mime == "application/octet-stream")
    #expect(try AttachmentPreparer.prepare(PickedFile(name: "a.md", data: bytes, origin: .file)).mime != "text/plain")
    #expect(refusal("lease.pdf", Data(count: AttachmentLimits.fileBytes + 1)) == .fileTooLarge(name: "lease.pdf"))
    #expect(refusal("broken.png", bytes) == .unreadable(name: "broken.png"))
  }

  @Test func aFolderAndAHugeFileAreRefusedBeforeTheyAreRead() throws {
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    defer { try? FileManager.default.removeItem(at: base) }
    try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
    #expect(throws: AttachmentProblem.folder) { try PickedFile.read(base) }
    let big = base.appending(path: "video.mov")
    #expect(FileManager.default.createFile(atPath: big.path, contents: nil))
    let handle = try FileHandle(forWritingTo: big)
    try handle.truncate(atOffset: UInt64(AttachmentLimits.fileBytes + 1))
    try handle.close()
    #expect(throws: AttachmentProblem.fileTooLarge(name: "video.mov")) { try PickedFile.read(big) }
  }
}

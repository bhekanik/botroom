import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public typealias AttachmentSource = @Sendable () async -> Result<PickedFile, AttachmentProblem>

public struct PickedFile: Sendable {
  public enum Origin: Sendable { case photo, file }
  public let name: String
  public let data: Data
  public let origin: Origin

  public init(name: String, data: Data, origin: Origin) {
    self.name = name
    self.data = data
    self.origin = origin
  }

  public static func result(_ url: URL, origin: Origin = .file) -> Result<PickedFile, AttachmentProblem> {
    do throws(AttachmentProblem) { return .success(try read(url, origin: origin)) } catch { return .failure(error) }
  }

  static func read(_ url: URL, origin: Origin = .file) throws(AttachmentProblem) -> PickedFile {
    let name = url.lastPathComponent
    guard let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey, .contentTypeKey]) else { throw .unreadable(name: name) }
    if values.isDirectory == true { throw .folder }
    let limit = values.contentType?.conforms(to: .image) == true ? AttachmentLimits.sourcePhotoBytes : AttachmentLimits.fileBytes
    if let size = values.fileSize, size > limit { throw .fileTooLarge(name: name) }
    guard let data = try? Data(contentsOf: url) else { throw .unreadable(name: name) }
    return PickedFile(name: name, data: data, origin: origin)
  }
}

public struct PreparedAttachment: Sendable, Equatable {
  public let name: String
  public let mime: String
  public let data: Data
  public let resized: Bool
}

public enum AttachmentPreparer {
  public static func prepare(_ file: PickedFile) throws(AttachmentProblem) -> PreparedAttachment {
    let name = cleanName(file.name, fallback: file.origin == .photo ? "Photo" : "File")
    guard !file.data.isEmpty else { throw .empty(name: name) }
    let claimed = UTType(filenameExtension: (name as NSString).pathExtension)
    if let photo = photo(in: file.data), photo.type == .png || photo.type == .jpeg || photo.type.conforms(to: .heic) || photo.type.conforms(to: .heif) || file.origin == .photo {
      return try prepare(photo, name: name, data: file.data)
    }
    if claimed == .png || claimed == .jpeg || claimed == .heic || claimed == .heif { throw .unreadable(name: name) }
    if (name as NSString).pathExtension.lowercased() == "txt" {
      guard file.data.count <= AttachmentLimits.textBytes else { throw .textTooLarge(name: name) }
      guard let text = String(data: file.data, encoding: .utf8),
            !text.unicodeScalars.contains(where: { $0.value < 0x20 && ![0x09, 0x0A, 0x0D].contains($0.value) }) else { throw .notPlainText(name: name) }
      return PreparedAttachment(name: name, mime: "text/plain", data: file.data, resized: false)
    }
    guard file.data.count <= AttachmentLimits.fileBytes else { throw .fileTooLarge(name: name) }
    return PreparedAttachment(name: name, mime: otherType(claimed), data: file.data, resized: false)
  }

  private struct Photo {
    let source: CGImageSource
    let type: UTType
    let width: Int
    let height: Int
    let frames: Int
  }

  private static func photo(in data: Data) -> Photo? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil), let identifier = CGImageSourceGetType(source),
          let type = UTType(identifier as String), type.conforms(to: .image),
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int, let height = properties[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0 else { return nil }
    return Photo(source: source, type: type, width: width, height: height, frames: CGImageSourceGetCount(source))
  }

  private static func prepare(_ photo: Photo, name: String, data: Data) throws(AttachmentProblem) -> PreparedAttachment {
    let fits = photo.width * photo.height <= AttachmentLimits.photoPixels && max(photo.width, photo.height) <= AttachmentLimits.photoSide
    if fits, data.count <= AttachmentLimits.photoBytes {
      if photo.type == .png, photo.frames == 1 { return PreparedAttachment(name: named(name, ["png"]), mime: "image/png", data: data, resized: false) }
      if photo.type == .jpeg, data.starts(with: [0xFF, 0xD8]), data.suffix(2) == Data([0xFF, 0xD9]) {
        return PreparedAttachment(name: named(name, ["jpg", "jpeg"]), mime: "image/jpeg", data: data, resized: false)
      }
    }
    guard let encoded = encode(photo) else { throw .unreadable(name: name) }
    let wasOverLimit = (photo.type == .png || photo.type == .jpeg) && data.count > AttachmentLimits.photoBytes
    return PreparedAttachment(name: named(name, ["jpg", "jpeg"]), mime: "image/jpeg", data: encoded.data, resized: encoded.reduced || wasOverLimit)
  }

  private static func encode(_ photo: Photo) -> (data: Data, reduced: Bool)? {
    let longest = Double(max(photo.width, photo.height))
    let pixelScale = (Double(AttachmentLimits.photoPixels) * 0.99 / Double(photo.width * photo.height)).squareRoot()
    var side = min(longest, longest * pixelScale, Double(AttachmentLimits.photoSide)).rounded(.down)
    while side >= 64 {
      guard let image = CGImageSourceCreateThumbnailAtIndex(photo.source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: Int(side),
      ] as CFDictionary).flatMap(opaque) else { return nil }
      for quality in [0.9, 0.8, 0.65] {
        guard let data = jpeg(image, quality: quality) else { return nil }
        if data.count <= AttachmentLimits.photoBytes { return (data, side < longest || quality < 0.9) }
      }
      side = (side * 0.8).rounded(.down)
    }
    return nil
  }

  private static func opaque(_ image: CGImage) -> CGImage? {
    switch image.alphaInfo {
    case .none, .noneSkipFirst, .noneSkipLast: return image
    default: break
    }
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    let bounds = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    context.fill(bounds)
    context.draw(image, in: bounds)
    return context.makeImage()
  }

  private static func jpeg(_ image: CGImage, quality: Double) -> Data? {
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    return CGImageDestinationFinalize(destination) ? data as Data : nil
  }

  private static func otherType(_ type: UTType?) -> String {
    let plain = "application/octet-stream"
    guard let mime = type?.preferredMIMEType?.lowercased(), mime != "text/plain", !AttachmentLimits.photoTypes.contains(mime),
          mime.wholeMatch(of: /[a-z0-9][a-z0-9!#$&^_.+\-]*\/[a-z0-9][a-z0-9!#$&^_.+\-]*/) != nil else { return plain }
    return mime
  }

  static func cleanName(_ raw: String, fallback: String) -> String {
    let allowed = raw.unicodeScalars.filter { $0.value >= 0x20 && $0.value != 0x7F && $0 != "/" && $0 != "\\" }
    let name = String(String.UnicodeScalarView(allowed)).trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else { return fallback }
    return shortened(name)
  }

  private static func named(_ name: String, _ extensions: [String]) -> String {
    let current = (name as NSString).pathExtension.lowercased()
    if extensions.contains(current) { return name }
    let isImageName = UTType(filenameExtension: current)?.conforms(to: .image) == true
    let stem = isImageName ? (name as NSString).deletingPathExtension : name
    return shortened("\(stem).\(extensions[0])")
  }

  private static func shortened(_ name: String) -> String {
    guard name.utf16.count > AttachmentLimits.nameLength else { return name }
    let ending = (name as NSString).pathExtension
    let suffix = ending.isEmpty || ending.utf16.count > 12 ? "" : ".\(ending)"
    var stem = suffix.isEmpty ? name : (name as NSString).deletingPathExtension
    while stem.utf16.count + suffix.utf16.count > AttachmentLimits.nameLength { stem.removeLast() }
    return stem + suffix
  }
}

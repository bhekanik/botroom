import Foundation

public struct PickedSkillFiles: Equatable, Sendable {
  public var files: [SkillFile] = []
  public var skipped: [SkippedSkillFile] = []

  public init() {}
  init(files: [SkillFile]) { self.files = files }
}

public struct PickedSkillZip: Sendable {
  public let zip: Data
  public let skipped: [SkippedSkillFile]
}

public enum SkillPicking {
  static let unreadable = "Couldn’t read these skill files. Try again."

  static func tooLarge(_ bytes: Int) -> String? {
    guard bytes > SkillLimits.upload else { return nil }
    return "The zip is \(SkillLimits.megabytes(bytes)); the limit is \(SkillLimits.megabytes(SkillLimits.upload)). Remove large data files and try again."
  }

  public static func pasted(_ text: String) -> [SkillFile] { [SkillFile(path: "SKILL.md", text: text)] }

  public static func files(_ urls: [URL]) -> PickedSkillFiles {
    var picked = PickedSkillFiles()
    for url in urls where !url.lastPathComponent.hasPrefix(".") {
      let path = url.lastPathComponent
      func skip(_ reason: String) { picked.skipped.append(SkippedSkillFile(path: path, reason: reason)) }
      if picked.files.count + picked.skipped.count >= SkillLimits.picked { skip("Too many files."); continue }
      let limit = path.lowercased() == "skill.md" ? SkillLimits.body : SkillLimits.file
      let opened = url.startAccessingSecurityScopedResource()
      defer { if opened { url.stopAccessingSecurityScopedResource() } }
      guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { skip("Couldn’t be read."); continue }
      if size > (limit == SkillLimits.body ? limit + 8192 : limit) { skip("Over \(SkillLimits.number(limit)) bytes."); continue }
      guard let data = try? Data(contentsOf: url) else { skip("Couldn’t be read."); continue }
      picked.files.append(SkillFile(path: path, text: String(decoding: data, as: UTF8.self)))
    }
    return picked
  }

  public static func zip(_ url: URL) -> ServiceRead<PickedSkillZip> {
    let opened = url.startAccessingSecurityScopedResource()
    defer { if opened { url.stopAccessingSecurityScopedResource() } }
    guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { return .failed(unreadable) }
    if let problem = tooLarge(size) { return .failed(problem) }
    return (try? Data(contentsOf: url)).map { .value(PickedSkillZip(zip: $0, skipped: [])) } ?? .failed(unreadable)
  }

  public static func folder(_ url: URL) -> ServiceRead<PickedSkillZip> {
    let opened = url.startAccessingSecurityScopedResource()
    defer { if opened { url.stopAccessingSecurityScopedResource() } }
    let root = url.resolvingSymlinksInPath()
    let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]
    guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: Array(keys), options: [.skipsHiddenFiles]) else { return .failed(unreadable) }
    var found: [(url: URL, path: String, size: Int)] = []
    while let file = walker.nextObject() as? URL {
      guard let values = try? file.resourceValues(forKeys: keys), values.isRegularFile == true, values.isSymbolicLink != true else { continue }
      found.append((file, file.pathComponents.suffix(walker.level).joined(separator: "/"), values.fileSize ?? 0))
    }
    found.sort { $0.path < $1.path }

    let workspace = FileManager.default.temporaryDirectory.appending(path: "skill-import-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: workspace) }
    let name = root.lastPathComponent
    let copy = workspace.appending(path: name)
    guard (try? FileManager.default.createDirectory(at: copy, withIntermediateDirectories: true)) != nil else { return .failed(unreadable) }
    var skipped: [SkippedSkillFile] = []
    var total = 0
    for (file, relative, size) in found {
      let path = "\(name)/\(relative)"
      if size > SkillLimits.importFile { skipped.append(SkippedSkillFile(path: path, reason: "Over \(SkillLimits.megabytes(SkillLimits.importFile)).")); continue }
      if total + size > SkillLimits.importTotal {
        skipped.append(SkippedSkillFile(path: path, reason: "Over the \(SkillLimits.megabytes(SkillLimits.importTotal)) skill total."))
        continue
      }
      let target = copy.appending(path: relative)
      do {
        try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: file, to: target)
        total += size
      } catch {
        skipped.append(SkippedSkillFile(path: path, reason: "Couldn’t be read."))
      }
    }
    return zipped(copy).map { .value(PickedSkillZip(zip: $0, skipped: skipped)) } ?? .failed(unreadable)
  }

  private static func zipped(_ folder: URL) -> Data? {
    var zip: Data?
    var problem: NSError?
    NSFileCoordinator().coordinate(readingItemAt: folder, options: .forUploading, error: &problem) { zip = try? Data(contentsOf: $0) }
    return problem == nil ? zip : nil
  }
}

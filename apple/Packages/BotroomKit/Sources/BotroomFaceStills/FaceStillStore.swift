import CryptoKit
import Foundation
#if os(macOS)
import Security
#endif

public struct FaceStillStore: Sendable {
  public static let appGroup = "group.xyz.planetaryescape.Botroom"

  public enum Appearance: String, CaseIterable, Sendable {
    case light, dark
  }

  public struct Face: Equatable, Sendable {
    public let botId: String
    public let specKey: String

    public init(botId: String, specKey: String) {
      self.botId = botId
      self.specKey = specKey
    }
  }

  private let root: URL

  public init(root: URL) { self.root = root }

  public static func shared() -> FaceStillStore? {
    #if os(macOS)
    guard hasAppGroupEntitlement else { return nil }
    #endif
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup).map(FaceStillStore.init(root:))
  }

  #if os(macOS)
  private static var hasAppGroupEntitlement: Bool {
    guard let task = SecTaskCreateFromSelf(nil),
          let groups = SecTaskCopyValueForEntitlement(task, "com.apple.security.application-groups" as CFString, nil) as? [String] else { return false }
    return groups.contains(appGroup)
  }
  #endif

  public func sync(partition: String, faces: [Face], render: (Face, Appearance) -> Data?) throws {
    guard Self.isSafe(partition) else { return }
    let folder = self.folder(partition)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var drawn = manifest(partition)
    let wanted = Set(faces.map { Self.fileName($0.botId) })
    for gone in Set(drawn.keys).subtracting(wanted) {
      for appearance in Appearance.allCases { try? FileManager.default.removeItem(at: stillURL(gone, partition, appearance)) }
      drawn[gone] = nil
    }
    for face in faces {
      let name = Self.fileName(face.botId)
      guard drawn[name] != face.specKey else { continue }
      let images = Appearance.allCases.compactMap { appearance in render(face, appearance).map { (appearance, $0) } }
      guard images.count == Appearance.allCases.count else { continue }
      for (appearance, png) in images { try Self.write(png, to: stillURL(name, partition, appearance)) }
      drawn[name] = face.specKey
    }
    try Self.write(JSONEncoder().encode(drawn), to: manifestURL(partition))
    try Self.write(JSONEncoder().encode(Active(v: 1, partition: partition)), to: activeURL)
  }

  public func remove(partition: String) {
    guard Self.isSafe(partition) else { return }
    try? FileManager.default.removeItem(at: folder(partition))
    if activePartition == partition { try? FileManager.default.removeItem(at: activeURL) }
  }

  public func still(botId: String, appearance: Appearance) -> Data? {
    guard !botId.isEmpty, let partition = activePartition else { return nil }
    return try? Data(contentsOf: stillURL(Self.fileName(botId), partition, appearance))
  }

  private struct Active: Codable {
    let v: Int
    let partition: String
  }

  private var activePartition: String? {
    guard let data = try? Data(contentsOf: activeURL), let active = try? JSONDecoder().decode(Active.self, from: data),
          Self.isSafe(active.partition) else { return nil }
    return active.partition
  }

  private var activeURL: URL { root.appending(path: "active.json") }
  private func folder(_ partition: String) -> URL { root.appending(path: "faces/\(partition)", directoryHint: .isDirectory) }
  private func manifestURL(_ partition: String) -> URL { folder(partition).appending(path: "stills.json") }
  private func stillURL(_ name: String, _ partition: String, _ appearance: Appearance) -> URL {
    folder(partition).appending(path: "\(name)-rest-\(appearance.rawValue).png")
  }

  private func manifest(_ partition: String) -> [String: String] {
    guard let data = try? Data(contentsOf: manifestURL(partition)) else { return [:] }
    return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
  }

  private static func fileName(_ botId: String) -> String {
    SHA256.hash(data: Data(botId.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  private static func isSafe(_ partition: String) -> Bool {
    !partition.isEmpty && partition.unicodeScalars.allSatisfy { CharacterSet.alphanumerics.contains($0) }
  }

  private static func write(_ data: Data, to url: URL) throws {
    #if os(iOS)
    try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try data.write(to: url, options: .atomic)
    #endif
  }
}

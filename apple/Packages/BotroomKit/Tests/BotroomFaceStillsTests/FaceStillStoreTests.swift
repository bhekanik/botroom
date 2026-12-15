import Foundation
import Testing
@testable import BotroomFaceStills

@Suite struct FaceStillStoreTests {
  private let root = FileManager.default.temporaryDirectory.appending(path: "face-stills-\(UUID().uuidString)", directoryHint: .isDirectory)
  private var store: FaceStillStore { FaceStillStore(root: root) }
  private let pa = FaceStillStore.Face(botId: "bot/pa", specKey: "blob-sky")

  private func png(_ face: FaceStillStore.Face, _ appearance: FaceStillStore.Appearance) -> Data {
    Data("\(face.specKey)-\(appearance.rawValue)".utf8)
  }

  @Test func theExtensionReadsTheStillForTheAppearance() throws {
    try store.sync(partition: "acct1", faces: [pa], render: png)
    #expect(store.still(botId: "bot/pa", appearance: .dark) == Data("blob-sky-dark".utf8))
    #expect(store.still(botId: "bot/pa", appearance: .light) == Data("blob-sky-light".utf8))
    #expect(store.still(botId: "someone-else", appearance: .light) == nil)
    #expect(store.still(botId: "", appearance: .light) == nil)
  }

  @Test func onlyTheSignedInAccountsFacesAreRead() throws {
    try store.sync(partition: "acct1", faces: [pa], render: png)
    try store.sync(partition: "acct2", faces: [], render: png)
    #expect(store.still(botId: "bot/pa", appearance: .light) == nil)
  }

  @Test func signOutRemovesTheFacesAndTheActiveAccount() throws {
    try store.sync(partition: "acct1", faces: [pa], render: png)
    store.remove(partition: "acct1")
    #expect(store.still(botId: "bot/pa", appearance: .light) == nil)
    #expect(!FileManager.default.fileExists(atPath: root.appending(path: "faces/acct1").path))
    #expect(!FileManager.default.fileExists(atPath: root.appending(path: "active.json").path))
  }

}

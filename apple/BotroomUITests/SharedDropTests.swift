import XCTest

final class SharedDropTests: XCTestCase {
  private let item = SharedDropItem(
    partition: "server-one/account-one", botId: "original", botName: "Penny", chatId: "desk", text: "Review this"
  )

  func testOnlyAStoredFileNameCanSupplyTheUploadId() {
    let id = UUID().uuidString.lowercased()
    for suffix in ["", ".jpg", ".pdf"] {
      let stored = SharedDropAttachment(fileName: "Report", mimeType: "application/pdf", storedName: id + suffix)
      XCTAssertEqual(stored.uploadId, id)
    }
    for invalid in ["unrelated.pdf", "../\(id).pdf", "\(id).nested.pdf"] {
      let stored = SharedDropAttachment(fileName: "Report", mimeType: "application/pdf", storedName: invalid)
      XCTAssertNil(stored.uploadId)
    }
  }

  func testStagingRejectsOversizedAndEmptyFilesWithoutTruncating() throws {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: url) }
    let data = Data("photo".utf8)
    try data.write(to: url)
    XCTAssertEqual(try SharedDropStore.readFile(at: url, limit: data.count), data)
    XCTAssertThrowsError(try SharedDropStore.readFile(at: url, limit: data.count - 1)) {
      XCTAssertEqual($0 as? SharedDropStore.FileProblem, .tooLarge)
    }
    try Data().write(to: url)
    XCTAssertThrowsError(try SharedDropStore.readFile(at: url)) {
      XCTAssertEqual($0 as? SharedDropStore.FileProblem, .unreadable)
    }
  }

  func testOnlyTheOriginalAccountAndBotCanReceiveTheShare() throws {
    let restored = try JSONDecoder().decode(SharedDropItem.self, from: JSONEncoder().encode(item))
    XCTAssertEqual(restored.id, item.id)
    XCTAssertEqual(restored.destination(in: "server-one/account-one", bots: ["new", "original"]), "original")
    XCTAssertNil(restored.destination(in: "server-one/account-one", bots: ["new"]))
    XCTAssertNil(restored.destination(in: "server-one/account-two", bots: ["original"]))
    XCTAssertNil(restored.destination(in: "server-two/account-one", bots: ["original"]))
  }

  func testUnboundSharesRemainReadableWithoutAnAutomaticRecipient() throws {
    let data = try JSONEncoder().encode(item)
    var object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    object.removeValue(forKey: "partition")
    let legacy = try JSONDecoder().decode(SharedDropItem.self, from: JSONSerialization.data(withJSONObject: object))
    XCTAssertEqual(legacy.composedMessage, "Review this")
    XCTAssertNil(legacy.destination(in: "server-one/account-one", bots: ["original"]))
  }
}

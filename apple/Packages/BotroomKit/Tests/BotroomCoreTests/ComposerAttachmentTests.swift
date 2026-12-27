import Foundation
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore

private let uploadPath = "POST /api/v1/chats/10779.0/attachments"

private struct UploadServer {
  static func stored(_ id: String, chatId: String = "10779.0", expires: Date = .now.addingTimeInterval(86_400), truncated: Bool = false) -> Result<HTTPResult, TransportFailure> {
    ScriptedCommands.ok(201, #"{"data":{"attachmentId":"\#(id)","resourceId":"attachment:\#(id)","chatId":"\#(chatId)","name":"n","mime":"image/png","bytes":3,"status":"ready","expires":\#(Int(expires.timeIntervalSince1970 * 1000)),"truncated":\#(truncated)},\#(ScriptedCommands.meta)}"#)
  }
}

private final class AttachmentServer: HTTPClient, @unchecked Sendable {
  struct Upload: Sendable, Equatable { let id: String; let name: String; let mime: String; let body: Data }
  private let lock = NSLock()
  private var storedFiles: [String: Upload] = [:]
  private var uploadLog: [Upload] = []
  private var deleteLog: [String] = []
  private var submitLog: [Data] = []
  private var operations: Set<String> = []
  private var loseUploads = 0
  private var loseSubmits = 0
  private var refuseSubmits = 0
  private var refuseUpload: String?
  private var expiry: TimeInterval = 86_400
  private var held = false

  func loseNextUpload() { lock.withLock { loseUploads += 1 } }
  func loseNextSubmit() { lock.withLock { loseSubmits += 1 } }
  func dropNextSubmit() { lock.withLock { refuseSubmits += 1 } }
  func refuseUploads(_ message: String?) { lock.withLock { refuseUpload = message } }
  func expireUploads(in seconds: TimeInterval) { lock.withLock { expiry = seconds } }
  func hold(_ value: Bool) { lock.withLock { held = value } }
  var uploads: [Upload] { lock.withLock { uploadLog } }
  var files: [Upload] { lock.withLock { Array(storedFiles.values) } }
  var deleted: [String] { lock.withLock { deleteLog } }
  var submits: [Data] { lock.withLock { submitLog } }
  var landed: Int { lock.withLock { operations.count } }

  static func ids(_ body: Data) -> [String] {
    struct Body: Decodable { let attachmentIds: [String]? }
    return (try? JSONDecoder().decode(Body.self, from: body))?.attachmentIds ?? []
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let path = request.url!.path
    if path.hasSuffix("/attachments") {
      while lock.withLock({ held }), !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) }
      if Task.isCancelled { throw .unreachable }
    }
    return try respond(request, path: path).get()
  }

  private func respond(_ request: URLRequest, path: String) -> Result<HTTPResult, TransportFailure> {
    lock.withLock {
      if path.hasSuffix("/attachments") {
        let query = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!.queryItems!
        let upload = Upload(id: query.first { $0.name == "operationId" }!.value!, name: query.first { $0.name == "name" }!.value!,
                            mime: request.value(forHTTPHeaderField: "Content-Type")!, body: request.httpBody!)
        uploadLog.append(upload)
        if let refuseUpload { return ScriptedCommands.error(400, "invalid_input", refuseUpload) }
        if let known = storedFiles[upload.id], known != upload { return ScriptedCommands.error(400, "invalid_input", "Upload identity changed.") }
        storedFiles[upload.id] = upload
        if loseUploads > 0 { loseUploads -= 1; return .failure(.unreachable) }
        return UploadServer.stored(upload.id, expires: .now.addingTimeInterval(expiry))
      }
      if path.hasSuffix("/delete") {
        let id = path.split(separator: "/").dropLast().last.map(String.init)!
        deleteLog.append(id)
        storedFiles[id] = nil
        return UploadServer.stored(id)
      }
      if path.hasSuffix("/messages") {
        submitLog.append(request.httpBody!)
        if refuseSubmits > 0 { refuseSubmits -= 1; return .failure(.unreachable) }
        let id = ComposerFixture.operationId(in: request.httpBody!)
        operations.insert(id)
        if loseSubmits > 0 { loseSubmits -= 1; return .failure(.unreachable) }
        return ScriptedCommands.receipt(id)
      }
      let id = request.url!.lastPathComponent
      return operations.contains(id) ? ScriptedCommands.receipt(id) : ScriptedCommands.error(404, "not_found")
    }
  }
}

@MainActor
private struct AttachmentComposer {
  let server = AttachmentServer()
  let base = FileManager.default.temporaryDirectory.appending(path: "attachments-\(UUID().uuidString)", directoryHint: .isDirectory)

  final class Session { var current = true; var signedOut = 0 }
  let session = Session()

  func make(window: @escaping @MainActor () -> TranscriptWindow? = { nil }) -> ComposerStore {
    let session = session
    return ComposerStore(botId: "bot-1", address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: "p",
                         client: CommandClient(http: server), storageBase: base, slowAfter: .milliseconds(50),
                         chatId: { "10779.0" }, openChat: { "10779.0" }, window: window,
                         isCurrent: { session.current }, onSignedOut: { session.signedOut += 1 })
  }

  var ledger: CommandLedger { CommandLedger(partition: "p", base: base) }

  var localFiles: [String] {
    let root = base.appending(path: "p/drafts")
    let folders = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
    return folders.filter { $0.hasSuffix(".files") }.flatMap { (try? FileManager.default.contentsOfDirectory(atPath: root.appending(path: $0).path)) ?? [] }
  }

  static func text(_ name: String = "note.txt", _ words: String = "hello") -> PickedFile { PickedFile(name: name, data: Data(words.utf8), origin: .file) }
}

@MainActor private func eventually(_ what: Comment, _ condition: @MainActor () -> Bool) async {
  for _ in 0..<600 where !condition() { try? await Task.sleep(for: .milliseconds(5)) }
  #expect(condition(), what)
}

@MainActor
@Suite struct ComposerAttachmentTests {
  @Test func filesUploadInOrderAndGoWithTheMessageOnce() async throws {
    let fixture = AttachmentComposer()
    var held = ComposerFixture.window([])
    let composer = fixture.make(window: { held })
    let png = try AttachmentFixture.photo(.png)
    await composer.attachments.add([PickedFile(name: "a+b & c.png", data: png, origin: .file), AttachmentComposer.text()])
    await eventually("both upload") { composer.attachments.allReady && composer.attachments.items.count == 2 }
    #expect(fixture.server.uploads.map(\.name) == ["a+b & c.png", "note.txt"])
    #expect(fixture.server.uploads.map(\.mime) == ["image/png", "text/plain"])
    #expect(fixture.server.uploads.first?.body == png)
    #expect(!composer.canSend(connected: true), "A message needs words.")
    composer.draft = "Read these"
    #expect(composer.canSend(connected: true, working: true), "Files can queue while a bot works.")
    #expect(composer.canSend(connected: true))
    let ids = composer.attachments.items.map(\.attachmentId)
    await composer.send(working: false)
    #expect(fixture.server.submits.map(AttachmentServer.ids) == [ids])
    #expect(composer.attachments.items.isEmpty)
    let sent = try #require(composer.outgoing.first)
    #expect(sent.attachments.map(\.attachmentId) == ids)
    #expect(await composer.attachmentData(sent.attachments[0].message) == png)
    #expect(fixture.localFiles.count == 2, "The sent photo stays on this device until the transcript has it.")
    held = ComposerFixture.window([TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "Read these", runId: "a2513737-ff9c-42fc-878f-e120eb31ae94")])
    composer.settle(with: held)
    #expect(composer.outgoing.isEmpty)
    #expect(fixture.localFiles.isEmpty)
    #expect(fixture.make().attachments.items.isEmpty)
  }

  @Test func fiveFilesAreRefusedAndFourAreKept() async {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    await composer.attachments.add((1...5).map { AttachmentComposer.text("\($0).txt") })
    #expect(composer.attachments.problem == .tooMany)
    #expect(composer.attachments.items.isEmpty)
    await composer.attachments.add((1...4).map { AttachmentComposer.text("\($0).txt") })
    #expect(composer.attachments.items.count == 4)
    #expect(composer.attachments.room == 0)
    await composer.attachments.add([AttachmentComposer.text()])
    #expect(composer.attachments.problem == .tooMany)
  }

  @Test func aLostUploadReplyRetriesTheSameFileUnderTheSameName() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    fixture.server.loseNextUpload()
    await composer.attachments.add([AttachmentComposer.text()])
    await eventually("the upload fails") { composer.attachments.items.first?.state == .failed }
    #expect(composer.attachments.failure == .couldntUpload)
    composer.draft = "Read it"
    #expect(!composer.canSend(connected: true))
    let item = try #require(composer.attachments.items.first)
    composer.attachments.retry(item.id)
    await eventually("the retry lands") { composer.attachments.allReady }
    #expect(fixture.server.uploads.count == 2)
    #expect(fixture.server.uploads[0] == fixture.server.uploads[1])
    #expect(fixture.server.files.count == 1)
  }

  @Test func aLostSendReplyIsReadAndNothingGoesTwice() async {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    await composer.attachments.add([AttachmentComposer.text()])
    await eventually("the upload lands") { composer.attachments.allReady }
    composer.draft = "Read it"
    fixture.server.loseNextSubmit()
    await composer.send(working: false)
    #expect(fixture.server.submits.count == 1)
    #expect(fixture.server.uploads.count == 1)
    #expect(fixture.server.landed == 1)
    #expect(composer.outgoing.map(\.state) == [.sent(steered: false)])
    #expect(composer.attachments.items.isEmpty)
  }

  @Test func aSendThatNeverLandedGivesItsFilesBackAndSendsTheSameRequest() async {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    await composer.attachments.add([AttachmentComposer.text()])
    await eventually("the upload lands") { composer.attachments.allReady }
    composer.draft = "Read it"
    let before = composer.attachments.items
    fixture.server.dropNextSubmit()
    await composer.send(working: false)
    #expect(composer.notice == .notLanded)
    #expect(composer.draft == "Read it")
    #expect(composer.attachments.items == before)
    await composer.send(working: false)
    #expect(fixture.server.submits.count == 2)
    #expect(fixture.server.submits.first == fixture.server.submits.last)
    #expect(fixture.server.uploads.count == 1)
    #expect(fixture.server.landed == 1)
  }

  @Test func aFileRemovedFromAMessageThatDidNotLandStaysForSendAgain() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    await composer.attachments.add([AttachmentComposer.text()])
    await eventually("the upload lands") { composer.attachments.allReady }
    composer.draft = "Read it"
    fixture.server.dropNextSubmit()
    await composer.send(working: false)
    composer.attachments.remove(try #require(composer.attachments.items.first).id)
    #expect(composer.attachments.items.isEmpty)
    #expect(fixture.server.deleted.isEmpty)
    let entry = try #require(composer.recoverable.first)
    await composer.sendAgain(entry.id, working: false)
    #expect(fixture.server.landed == 1)
    #expect(AttachmentServer.ids(try #require(fixture.server.submits.last)).count == 1)
  }

  @Test func dismissingAMessageDeletesItsFilesUnlessTheDraftStillHasThem() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    await composer.attachments.add([AttachmentComposer.text()])
    await eventually("the upload lands") { composer.attachments.allReady }
    composer.draft = "Read it"
    fixture.server.dropNextSubmit()
    await composer.send(working: false)
    composer.discard(try #require(composer.recoverable.first).id)
    #expect(composer.attachments.items.count == 1)
    #expect(fixture.server.deleted.isEmpty && fixture.localFiles.count == 1)

    fixture.server.dropNextSubmit()
    await composer.send(working: false)
    composer.attachments.remove(try #require(composer.attachments.items.first).id)
    composer.attachments.commitRemoval()
    #expect(fixture.server.deleted.isEmpty)
    composer.discard(try #require(composer.recoverable.first).id)
    await eventually("the file is deleted") { fixture.server.deleted.count == 1 }
    #expect(fixture.localFiles.isEmpty)
  }

  @Test func aRemovedFileCanBeKeptOrFlushedOnSendAndExpiry() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    await composer.attachments.add([AttachmentComposer.text("keep.txt"), AttachmentComposer.text("drop.txt")])
    await eventually("both upload") { composer.attachments.allReady && composer.attachments.items.count == 2 }
    let drop = composer.attachments.items[1]
    composer.attachments.remove(drop.id)
    #expect(composer.attachments.removed?.id == drop.id)
    #expect(fixture.server.deleted.isEmpty && fixture.localFiles.count == 2)
    composer.attachments.keepRemoved()
    #expect(composer.attachments.removed == nil && composer.attachments.items.map(\.id).contains(drop.id))
    #expect(fixture.server.deleted.isEmpty)
    composer.attachments.remove(drop.id)
    composer.draft = "Read it"
    await composer.send(working: false)
    await eventually("the server deletes it") { fixture.server.deleted == [drop.attachmentId] }
    #expect(composer.attachments.removed == nil)
    #expect(AttachmentServer.ids(try #require(fixture.server.submits.first)) == fixture.server.uploads.filter { $0.name == "keep.txt" }.map(\.id))

    let files = AttachmentFiles(partition: "p", botId: "short-delay", base: fixture.base)
    let short = DraftAttachments(items: [], address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c",
                                 client: AttachmentClient(http: fixture.server), files: files, removalDelay: .milliseconds(40),
                                 openChat: { "10779.0" }, isUsable: { true }, onSignedOut: {})
    await short.add([AttachmentComposer.text("expire.txt")])
    await eventually("short uploads") { short.allReady }
    let expiring = try #require(short.items.first)
    short.remove(expiring.id)
    #expect(short.removed?.id == expiring.id)
    await eventually("expiry deletes it") { short.removed == nil && fixture.server.deleted.contains(expiring.attachmentId) }
  }

  @Test func removingAFileWhileItUploadsCancelsItAndMovesOn() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    fixture.server.hold(true)
    await composer.attachments.add([AttachmentComposer.text("slow.txt"), AttachmentComposer.text("next.txt")])
    await eventually("the first upload is on the wire") { composer.attachments.items.first?.chatId != nil }
    let slow = try #require(composer.attachments.items.first)
    composer.attachments.remove(slow.id)
    fixture.server.hold(false)
    await eventually("the next file uploads") { composer.attachments.allReady && composer.attachments.items.count == 1 }
    #expect(fixture.server.uploads.map(\.name) == ["next.txt"])
    composer.invalidate()
    await eventually("the server is told") { fixture.server.deleted == [slow.attachmentId] }
  }

  @Test func keepingARemovedUploadingFileAssignsFreshIdAndReuploadsCleanly() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    fixture.server.hold(true)
    await composer.attachments.add([AttachmentComposer.text("restore.txt")])
    await eventually("upload starts") { composer.attachments.items.first?.state == .uploading && composer.attachments.items.first?.chatId != nil }
    let removed = try #require(composer.attachments.items.first)
    composer.attachments.remove(removed.id)
    composer.attachments.keepRemoved()
    let restored = try #require(composer.attachments.items.first)
    #expect(restored.id == removed.id)
    #expect(restored.attachmentId != removed.attachmentId)
    #expect(restored.state == .waiting)
    fixture.server.hold(false)
    await eventually("restored file finishes upload") { composer.attachments.allReady }
    #expect(composer.attachments.items.first?.state == .ready)
    #expect(composer.attachments.items.first?.attachmentId == restored.attachmentId)
  }

  @Test func keepingARemovedFileCannotExceedTheCountWhileAnotherIsPreparing() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    let batch = (0..<AttachmentLimits.count).map { AttachmentComposer.text("f\($0).txt") }
    await composer.attachments.add(batch)
    await eventually("initial batch ready") { composer.attachments.allReady }
    let first = try #require(composer.attachments.items.first)
    composer.attachments.remove(first.id)
    let incoming = AttachmentComposer.text("incoming.txt")
    let holdPrepare = AsyncStream<Void>.makeStream()
    let adding = Task {
      await composer.attachments.add(sources: [{
        for await _ in holdPrepare.stream { break }
        return .success(incoming)
      }])
    }
    await eventually("preparing incremented") { composer.attachments.preparing == 1 }
    composer.attachments.keepRemoved()
    #expect(composer.attachments.items.count == AttachmentLimits.count - 1)
    holdPrepare.continuation.yield()
    holdPrepare.continuation.finish()
    await adding.value
    #expect(composer.attachments.items.count == AttachmentLimits.count)
  }

  @Test func aDraftKeepsItsFilesAcrossARelaunchAndResumesTheUpload() async throws {
    let fixture = AttachmentComposer()
    fixture.server.hold(true)
    let first = fixture.make()
    await first.attachments.add([AttachmentComposer.text()])
    await eventually("the upload starts") { first.attachments.items.first?.state == .uploading }
    let id = try #require(first.attachments.items.first).attachmentId
    first.invalidate()
    fixture.server.hold(false)
    let second = fixture.make()
    #expect(second.attachments.items.map(\.attachmentId) == [id])
    #expect(second.attachments.items.map(\.state) == [.waiting])
    await second.recover()
    await eventually("the upload resumes") { second.attachments.allReady }
    #expect(Set(fixture.server.uploads.map(\.id)) == [id])
    #expect(fixture.server.files.count == 1)
  }

  @Test func anExpiredUploadGoesAgainFromTheLocalCopyBeforeTheSend() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    fixture.server.expireUploads(in: 10)
    await composer.attachments.add([AttachmentComposer.text()])
    await eventually("the upload lands") { composer.attachments.allReady }
    let first = try #require(composer.attachments.items.first).attachmentId
    fixture.server.expireUploads(in: 86_400)
    composer.draft = "Read it"
    await composer.send(working: false)
    let sent = AttachmentServer.ids(try #require(fixture.server.submits.first))
    #expect(sent.count == 1)
    #expect(sent != [first])
    #expect(sent == [fixture.server.uploads.last?.id])
    #expect(fixture.server.uploads.map(\.body) == [Data("hello".utf8), Data("hello".utf8)])
  }

  @Test func aServerRefusalIsShownAndBlocksSend() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    fixture.server.refuseUploads("Private attachment storage reached 64 MiB. Delete unused files first.")
    await composer.attachments.add([AttachmentComposer.text()])
    await eventually("the upload fails") { composer.attachments.items.first?.state == .failed }
    #expect(composer.attachments.failure == .refused("Private attachment storage reached 64 MiB. Delete unused files first."))
    composer.draft = "Read it"
    #expect(!composer.canSend(connected: true))
    composer.attachments.remove(try #require(composer.attachments.items.first).id)
    #expect(composer.canSend(connected: true))
  }

  @Test func signOutWipesTheFilesAndALateUploadWritesNothingBack() async throws {
    let fixture = AttachmentComposer()
    let composer = fixture.make()
    fixture.server.hold(true)
    await composer.attachments.add([AttachmentComposer.text()])
    await eventually("the upload starts") { composer.attachments.items.first?.state == .uploading }
    #expect(fixture.localFiles.count == 1)
    fixture.session.current = false
    composer.invalidate()
    RosterCache(base: fixture.base).wipe(partition: "p")
    fixture.server.hold(false)
    await composer.attachments.add([AttachmentComposer.text("late.txt")])
    try await Task.sleep(for: .milliseconds(100))
    composer.flushDraft()
    #expect(!FileManager.default.fileExists(atPath: fixture.base.appending(path: "p").path))
    #expect(fixture.make().attachments.items.isEmpty)
  }

  @Test func theTranscriptNamesTheFilesOfAPersonsMessage() throws {
    let body = #"{"data":{"entries":[{"id":1,"kind":"botroom.input","data":{"runId":"r","attachments":[{"id":"f1","name":"photo.png","mime":"image/png","bytes":12,"status":"linked"},{"id":"f2","name":"old.pdf","mime":"application/pdf","bytes":9,"status":"deleted"}]},"model":[{"role":"user","content":[{"type":"text","text":"Look"}]}]}],"window":{"start":0,"total":1,"firstId":1,"lastId":1,"hasEarlier":false,"hasLater":false}},\#(ScriptedCommands.meta)}"#
    let page = try #require(TranscriptPage.decode(Data(body.utf8)))
    let message = try #require(page.messages.first)
    #expect(message.text == "Look")
    #expect(message.attachments?.map(\.name) == ["photo.png", "old.pdf"])
    #expect(message.attachments?.map(\.isAvailable) == [true, false])
    let kept = try JSONDecoder().decode(TranscriptMessage.self, from: JSONEncoder().encode(message))
    #expect(kept.attachments == message.attachments)
  }

  @Test func filesCanAttachUploadAndQueueWhileWorkingAndRecoverOnRefusal() async throws {
    let fixture = AttachmentComposer()
    let activeRun = "a2513737-ff9c-42fc-878f-e120eb31ae94"
    let composer = ComposerStore(botId: "bot-1", address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: "p",
                                 client: CommandClient(http: fixture.server), storageBase: fixture.base, slowAfter: .milliseconds(50),
                                 chatId: { "10779.0" }, openChat: { "10779.0" }, window: { nil },
                                 snapshotRun: { (activeRun, .now) }, isCurrent: { fixture.session.current }, onSignedOut: {})
    await composer.attachments.add([AttachmentComposer.text("during-work.txt")])
    await eventually("upload finishes while working") { composer.attachments.allReady }
    composer.draft = "Check this file next"
    #expect(composer.canSend(connected: true, working: true))
    let ids = composer.attachments.items.map(\.attachmentId)
    await composer.send(working: true)
    #expect(fixture.server.submits.map(AttachmentServer.ids) == [ids])
    #expect(composer.attachments.items.isEmpty)
    #expect(composer.outgoing.map(\.state) == [.sent(steered: true)])
    #expect(composer.outgoing.first?.attachments.map(\.attachmentId) == ids)
  }
}

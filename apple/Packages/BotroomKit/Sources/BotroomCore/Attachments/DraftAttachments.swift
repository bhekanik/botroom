import Foundation
import Observation

@MainActor
@Observable
public final class DraftAttachments {
  public private(set) var items: [DraftAttachment]
  public private(set) var preparing = 0
  public private(set) var problem: AttachmentProblem?
  public private(set) var removed: DraftAttachment?

  @ObservationIgnored var changed: @MainActor () -> Void = {}
  @ObservationIgnored var isHeld: @MainActor (_ id: String) -> Bool = { _ in false }
  private let address: BotroomAddress
  private let cookie: String
  private let client: AttachmentClient
  private let line: AttachmentUploadLine
  private let files: AttachmentFiles
  private let removalDelay: Duration
  private let openChat: @MainActor () async -> String?
  private let isUsable: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var current: (id: String, attachmentId: String, task: Task<Void, Never>)?
  private var pendingRemoval: (item: DraftAttachment, index: Int, task: Task<Void, Never>)?
  private var invalidated = false
  private var usable: Bool { !invalidated && isUsable() }

  init(items: [DraftAttachment], address: BotroomAddress, cookie: String, client: AttachmentClient, files: AttachmentFiles,
       line: AttachmentUploadLine = .shared, removalDelay: Duration = .seconds(6), openChat: @escaping @MainActor () async -> String?,
       isUsable: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.items = items.map { item in
      var item = item
      if item.state == .uploading { item.state = .waiting }
      return item
    }
    self.address = address
    self.cookie = cookie
    self.client = client
    self.files = files
    self.line = line
    self.removalDelay = removalDelay
    self.openChat = openChat
    self.isUsable = isUsable
    self.onSignedOut = onSignedOut
  }

  public var isEmpty: Bool { items.isEmpty && preparing == 0 }
  public var room: Int { max(0, AttachmentLimits.count - items.count - preparing) }
  public var allReady: Bool { preparing == 0 && items.allSatisfy { $0.state == .ready } }
  public var failure: AttachmentProblem? { items.first { $0.state == .failed }?.problem }

  public func localFile(_ attachmentId: String) -> URL? {
    items.first { $0.attachmentId == attachmentId }.map { files.url($0.id) }
  }

  public func add(_ picked: [PickedFile]) async {
    await add(sources: picked.map { file in { .success(file) } })
  }

  public func add(sources: [AttachmentSource]) async {
    guard usable, !sources.isEmpty else { return }
    problem = nil
    guard sources.count <= room else { problem = .tooMany; return }
    preparing += sources.count
    for source in sources {
      let result = await Self.prepare(source)
      preparing -= 1
      guard usable else { continue }
      switch result {
      case .success(let prepared): keep(prepared)
      case .failure(let found): problem = found
      }
    }
  }

  public func report(_ found: AttachmentProblem) { problem = found }
  public func dismissProblem() { problem = nil }

  static func prepare(_ source: @escaping AttachmentSource) async -> Result<PreparedAttachment, AttachmentProblem> {
    await Task.detached(priority: .userInitiated) { () -> Result<PreparedAttachment, AttachmentProblem> in
      switch await source() {
      case .failure(let problem): return .failure(problem)
      case .success(let file):
        do throws(AttachmentProblem) { return .success(try AttachmentPreparer.prepare(file)) } catch { return .failure(error) }
      }
    }.value
  }

  private func keep(_ prepared: PreparedAttachment) {
    let item = DraftAttachment(id: CommandClient.newOperationId(), attachmentId: CommandClient.newOperationId(), prepared: prepared)
    do { try files.write(prepared.data, id: item.id) } catch { problem = .notSaved; return }
    items.append(item)
    changed()
    pump()
  }

  public func remove(_ id: String) {
    guard usable, let index = items.firstIndex(where: { $0.id == id }) else { return }
    commitRemoval()
    let item = items.remove(at: index)
    problem = nil
    if current?.id == id { current?.task.cancel() }
    changed()
    removed = item
    let task = Task { [weak self, removalDelay] in
      try? await Task.sleep(for: removalDelay)
      guard !Task.isCancelled else { return }
      self?.commitRemoval()
    }
    pendingRemoval = (item, index, task)
  }

  public func keepRemoved() {
    guard usable, let entry = pendingRemoval else { return }
    entry.task.cancel()
    pendingRemoval = nil
    removed = nil
    guard items.count + preparing < AttachmentLimits.count, !items.contains(where: { $0.id == entry.item.id }) else {
      deleteNow(entry.item)
      return
    }
    var restored = entry.item
    if restored.state == .uploading { restored.state = .waiting }
    if restored.state == .waiting || restored.chatId == nil {
      restored.attachmentId = CommandClient.newOperationId()
      restored.chatId = nil
      restored.expires = nil
    }
    items.insert(restored, at: min(entry.index, items.count))
    changed()
    if restored.state == .waiting { pump() }
  }

  func commitRemoval() {
    guard let entry = pendingRemoval else { return }
    entry.task.cancel()
    pendingRemoval = nil
    removed = nil
    deleteNow(entry.item)
  }

  private func deleteNow(_ item: DraftAttachment) {
    guard !isHeld(item.id) else { return }
    files.remove(item.id)
    guard let chatId = item.chatId else { return }
    Task { [client, address, cookie] in await client.delete(address, cookie: cookie, chatId: chatId, attachmentId: item.attachmentId) }
  }

  public func retry(_ id: String) {
    guard usable, let index = items.firstIndex(where: { $0.id == id && $0.state == .failed }) else { return }
    items[index].state = .waiting
    items[index].problem = nil
    changed()
    pump()
  }

  public func resume() { pump() }

  func renewStale(chatId: String?, now: Date = .now) async -> Bool {
    let stale = items.indices.filter { items[$0].isStale(chatId: chatId, now: now) }
    for index in stale {
      items[index].attachmentId = CommandClient.newOperationId()
      items[index].state = .waiting
      items[index].expires = nil
      items[index].chatId = nil
    }
    if !stale.isEmpty { changed() }
    pump()
    while let current { await current.task.value }
    return usable && allReady
  }

  func restore(_ restored: [DraftAttachment]) { items = restored }

  func clear() {
    commitRemoval()
    items = []
    problem = nil
  }

  func forget(_ sent: [DraftAttachment]) {
    let gone = Set(sent.map(\.id))
    guard items.contains(where: { gone.contains($0.id) }) else { return }
    items.removeAll { gone.contains($0.id) }
    changed()
  }

  func release(_ sent: [DraftAttachment]) {
    for item in sent where !items.contains(where: { $0.id == item.id }) && !isHeld(item.id) { files.remove(item.id) }
  }

  func discard(_ dropped: [DraftAttachment]) {
    for item in dropped where item.id != removed?.id && !items.contains(where: { $0.id == item.id }) { deleteNow(item) }
  }

  func sweep(keeping held: Set<String>) { files.sweep(keeping: held.union(items.map(\.id)).union(removed.map { [$0.id] } ?? [])) }

  func fileURL(_ id: String) -> URL { files.url(id) }

  func invalidate() {
    commitRemoval()
    invalidated = true
    current?.task.cancel()
    current = nil
  }

  private func pump() {
    guard current == nil, usable, let index = items.firstIndex(where: { $0.state == .waiting }) else { return }
    items[index].state = .uploading
    items[index].problem = nil
    let item = items[index]
    current = (item.id, item.attachmentId, Task { [weak self] in
      await self?.upload(item)
      self?.finish(item)
    })
  }

  private func finish(_ item: DraftAttachment) {
    guard !invalidated else { return }
    if current?.id == item.id && current?.attachmentId == item.attachmentId { current = nil }
    pump()
  }

  private func upload(_ item: DraftAttachment) async {
    guard let data = files.read(item.id) else { settle(item) { $0.state = .failed; $0.problem = .unreadable(name: item.name) }; return }
    guard let chatId = await openChat() else {
      guard !Task.isCancelled else { return }
      settle(item) { $0.state = .failed; $0.problem = .couldntUpload }
      return
    }
    guard usable, !Task.isCancelled, items.contains(where: { $0.id == item.id && $0.attachmentId == item.attachmentId }) else { return }
    settle(item) { $0.chatId = chatId }
    let result = await line.run { [client, address, cookie] in
      Task.isCancelled ? .unknown : await client.upload(address, cookie: cookie, chatId: chatId, attachment: item, data: data)
    }
    guard usable, !Task.isCancelled else { return }
    switch result {
    case .stored(let receipt):
      settle(item) { $0.state = .ready; $0.problem = nil; $0.truncated = receipt.truncated; $0.expires = receipt.expires }
    case .refused(let message):
      settle(item) { $0.state = .failed; $0.problem = .refused(message) }
    case .unknown:
      settle(item) { $0.state = .failed; $0.problem = .couldntUpload }
    case .signedOut:
      settle(item) { $0.state = .waiting }
      onSignedOut()
    }
  }

  private func settle(_ item: DraftAttachment, _ change: (inout DraftAttachment) -> Void) {
    guard usable, let index = items.firstIndex(where: { $0.id == item.id && $0.attachmentId == item.attachmentId }) else { return }
    change(&items[index])
    changed()
  }
}

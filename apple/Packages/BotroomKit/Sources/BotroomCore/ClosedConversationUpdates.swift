import Foundation

@MainActor
final class ClosedConversationUpdates {
  struct Update {
    let chatId: String
    let cursor: TranscriptCursor
    let page: TranscriptPage
    let saved: TranscriptCache.Saved
  }

  var mayRead: (String) -> Bool = { _ in false }
  var isFollowed: (String) -> Bool = { _ in true }
  var view: () -> TranscriptView = { .standard }
  var onUpdated: (Update) -> Void = { _ in }
  var onRemoved: (String) -> Void = { _ in }
  var onSignedOut: () -> Void = {}

  static let readsAtOnce = 4
  private let cache: TranscriptCache
  private let spacing: Duration
  private let read: (_ chatId: String, _ cursor: TranscriptCursor, _ view: TranscriptView) async -> TranscriptRead
  private var due: Set<String> = []
  private var worker: Task<Void, Never>?
  private var lastRound: ContinuousClock.Instant?
  private var following: [UUID: Task<Void, Never>] = [:]
  private var reading: Set<String> = []
  private var again: Set<String> = []
  private var generation = 0

  init(cache: TranscriptCache, spacing: Duration,
       read: @escaping (_ chatId: String, _ cursor: TranscriptCursor, _ view: TranscriptView) async -> TranscriptRead) {
    self.cache = cache
    self.spacing = spacing
    self.read = read
  }

  func request(_ chatIds: some Sequence<String>) {
    due.formUnion(chatIds)
    guard worker == nil, !due.isEmpty else { return }
    worker = Task { [weak self] in await self?.drain() }
  }

  func follow(_ chatIds: [String]) {
    guard !chatIds.isEmpty else { return }
    let id = UUID()
    following[id] = Task { [weak self] in
      await self?.bringUpToDate(chatIds)
      self?.following[id] = nil
    }
  }

  func bringUpToDate(_ chatIds: [String]) async {
    await withTaskGroup(of: Void.self) { group in
      var waiting = chatIds.makeIterator()
      for _ in 0..<Self.readsAtOnce {
        guard let chatId = waiting.next() else { break }
        group.addTask { await self.update(chatId) }
      }
      while await group.next() != nil {
        guard !Task.isCancelled, let chatId = waiting.next() else { continue }
        group.addTask { await self.update(chatId) }
      }
    }
  }

  func stop() {
    generation &+= 1
    worker?.cancel()
    worker = nil
    for task in following.values { task.cancel() }
    following = [:]
    due = []
    reading = []
    again = []
  }

  private func drain() async {
    defer { if !Task.isCancelled { worker = nil } }
    while !due.isEmpty {
      if let lastRound {
        let wait = lastRound + spacing - ContinuousClock.now
        if wait > .zero { try? await Task.sleep(for: wait) }
      }
      guard !Task.isCancelled else { return }
      lastRound = .now
      let round = due.sorted()
      due = []
      for chatId in round {
        await update(chatId)
        guard !Task.isCancelled else { return }
      }
    }
  }

  private func update(_ chatId: String) async {
    guard reading.insert(chatId).inserted else {
      again.insert(chatId)
      return
    }
    let started = generation
    repeat {
      again.remove(chatId)
      await readMissed(chatId)
      guard started == generation else { return }
    } while again.contains(chatId) && !Task.isCancelled
    reading.remove(chatId)
  }

  private func readMissed(_ chatId: String) async {
    guard mayRead(chatId), !isFollowed(chatId) else { return }
    let started = generation
    let held = cache.saved(chatId: chatId)
    guard held != nil || cache.hasRoom else { return }
    let lastId = held?.window.lastId
    let view = held?.view ?? view()
    let cursor = lastId.map(TranscriptCursor.after) ?? .tail
    guard let result = await answer(chatId, cursor, view, lastId: lastId, started: started) else { return }
    if let held, let lastId, Self.isCleared(result, held: held.window, lastId: lastId) {
      cache.remove(chatId: chatId)
      onRemoved(chatId)
      return
    }
    guard case .page(let page) = result, !page.entryIds.isEmpty else { return }
    guard let held, lastId != nil else {
      save([page], page: page, cursor: .tail, chatId: chatId, view: view)
      return
    }
    guard page.window.hasLater else {
      save(TranscriptCache.appending(page, to: held.pages), page: page, cursor: cursor, chatId: chatId, view: view)
      return
    }
    guard case .page(let latest)? = await answer(chatId, .tail, view, lastId: lastId, started: started),
          !latest.entryIds.isEmpty else { return }
    save([latest], page: latest, cursor: .tail, chatId: chatId, view: view)
  }

  private func answer(_ chatId: String, _ cursor: TranscriptCursor, _ view: TranscriptView, lastId: String?, started: Int) async -> TranscriptRead? {
    let result = await read(chatId, cursor, view)
    guard !Task.isCancelled, started == generation, mayRead(chatId) else { return nil }
    if result == .signedOut {
      onSignedOut()
      return nil
    }
    guard !isFollowed(chatId), cache.saved(chatId: chatId)?.window.lastId == lastId else { return nil }
    return result
  }

  private func save(_ pages: [TranscriptPage], page: TranscriptPage, cursor: TranscriptCursor, chatId: String, view: TranscriptView) {
    guard cache.save(pages.map(\.settled), chatId: chatId, view: view), let saved = cache.saved(chatId: chatId) else { return }
    onUpdated(Update(chatId: chatId, cursor: cursor, page: page, saved: saved))
  }

  private static func isCleared(_ result: TranscriptRead, held: TranscriptWindow, lastId: String) -> Bool {
    switch result {
    case .staleCursor: true
    case .page(let page): page.window.total == 0 || held.merge(page, cursor: .after(lastId)) == .rewritten
    case .signedOut, .missing, .failed: false
    }
  }
}

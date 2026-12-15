import Foundation

@MainActor
final class ClosedConversationCacheChecks {
  var isActive: () -> Bool = { false }
  var isFollowed: (String) -> Bool = { _ in true }
  var onRemoved: (String) -> Void = { _ in }
  var onSignedOut: () -> Void = {}

  private let cache: TranscriptCache
  private let spacing: Duration
  private let read: (_ chatId: String, _ lastId: String) async -> TranscriptRead
  private var due: Set<String> = []
  private var worker: Task<Void, Never>?
  private var lastRound: ContinuousClock.Instant?

  init(cache: TranscriptCache, spacing: Duration, read: @escaping (_ chatId: String, _ lastId: String) async -> TranscriptRead) {
    self.cache = cache
    self.spacing = spacing
    self.read = read
  }

  func request(_ chatIds: some Sequence<String>) {
    due.formUnion(chatIds)
    guard worker == nil, !due.isEmpty else { return }
    worker = Task { [weak self] in await self?.drain() }
  }

  func stop() {
    worker?.cancel()
    worker = nil
    due = []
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
        guard isActive(), !isFollowed(chatId), let held = cache.heldWindow(chatId: chatId), let lastId = held.lastId else { continue }
        let result = await read(chatId, lastId)
        guard !Task.isCancelled, isActive() else { return }
        if result == .signedOut { onSignedOut(); return }
        guard Self.isCleared(result, held: held, lastId: lastId), !isFollowed(chatId), cache.heldWindow(chatId: chatId)?.lastId == lastId else { continue }
        cache.remove(chatId: chatId)
        onRemoved(chatId)
      }
    }
  }

  private static func isCleared(_ result: TranscriptRead, held: TranscriptWindow, lastId: String) -> Bool {
    switch result {
    case .staleCursor: true
    case .page(let page): page.window.total == 0 || held.merge(page, cursor: .after(lastId)) == .rewritten
    case .signedOut, .missing, .failed: false
    }
  }
}

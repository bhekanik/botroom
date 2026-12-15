import Foundation
import Observation

@MainActor @Observable
public final class SearchStore {
  public enum Phase: Equatable, Sendable { case idle, waiting, loaded, rebuilding, offline, unreachable, failed }

  public private(set) var phase: Phase = .idle
  public private(set) var results: [SearchResult] = []
  public private(set) var directory: SearchDirectory?
  public var people: [SearchPerson] { directory?.people ?? [] }
  public private(set) var artifacts: [SearchArtifact] = []
  public private(set) var artifactsLoading = false
  public var grouping: SearchGrouping = .best
  public var query = "" { didSet { if query != oldValue { changed(after: delay) } } }
  public var filters = SearchFilters() {
    didSet {
      guard filters != oldValue else { return }
      if filters.bot != oldValue.bot { loadArtifacts() }
      changed(after: .zero)
    }
  }
  public var terms: SearchTerms { SearchTerms(query) }
  public var isActive: Bool { !asks && !terms.isEmpty }
  private var asks: Bool { filters.isEmpty && query.drop(while: \.isWhitespace).first == "@" }

  private let client: SearchClient
  private let delay: Duration
  private let rebuildWait: Duration
  private let now: @Sendable () -> Date
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var session = SearchStore.newSession()
  private var sentOpened = false
  private var opened = false
  private var asked = 0
  private var artifactsAsked = 0
  private var opening = 0
  @ObservationIgnored private var task: Task<Void, Never>?

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, delay: Duration = .milliseconds(200),
       rebuildWait: Duration = .seconds(3), now: @escaping @Sendable () -> Date = { .now },
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    client = SearchClient(http: http, address: address, cookie: cookie)
    self.delay = delay
    self.rebuildWait = rebuildWait
    self.now = now
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
  }

  private static func newSession() -> String { UUID().uuidString.lowercased() }

  public func open(bot: String? = nil) {
    guard isCurrent() else { return }
    close()
    opened = true
    opening &+= 1
    session = Self.newSession()
    filters = SearchFilters(bot: bot)
    let started = opening
    Task {
      let read = await client.directory()
      guard started == opening, opened, isCurrent() else { return }
      if case .value(let found) = read { directory = found }
      if case .signedOut = read { signedOut() }
    }
  }

  public func close() {
    opened = false
    sentOpened = false
    asked &+= 1
    artifactsAsked &+= 1
    task?.cancel()
    task = nil
    query = ""
    filters = SearchFilters()
    grouping = .best
    results = []
    artifacts = []
    artifactsLoading = false
    phase = .idle
  }

  func endSession() {
    close()
    directory = nil
  }

  public func retry() { changed(after: .zero) }

  public func recordOpened(_ result: SearchResult) {
    send(.resultOpened, kind: result.kind.rawValue)
  }

  private func changed(after wait: Duration) {
    guard opened else { return }
    asked &+= 1
    task?.cancel()
    guard isActive else {
      task = nil
      results = []
      phase = .idle
      return
    }
    phase = .waiting
    if !sentOpened {
      sentOpened = true
      send(.opened, kind: nil)
    }
    let started = asked
    task = Task { [weak self] in
      if wait > .zero { try? await Task.sleep(for: wait) }
      await self?.search(started)
    }
  }

  private func search(_ started: Int) async {
    while !Task.isCancelled, started == asked, opened, isCurrent() {
      let read = await client.results(query.trimmingCharacters(in: .whitespacesAndNewlines), filters: filters, now: now())
      guard !Task.isCancelled, started == asked, opened, isCurrent() else { return }
      switch read {
      case .value(let found): results = found; phase = .loaded; return
      case .signedOut: signedOut(); return
      case .offline: results = []; phase = .offline; return
      case .unreachable: results = []; phase = .unreachable; return
      case .failed: results = []; phase = .failed; return
      case .rebuilding:
        results = []
        phase = .rebuilding
        do { try await Task.sleep(for: rebuildWait) } catch { return }
      }
    }
  }

  private func loadArtifacts() {
    artifactsAsked &+= 1
    artifacts = []
    artifactsLoading = filters.bot != nil
    guard opened, let bot = filters.bot else { return }
    let started = artifactsAsked
    Task {
      let read = await client.artifacts(bot: bot)
      guard started == artifactsAsked, opened, isCurrent() else { return }
      artifactsLoading = false
      if case .value(let found) = read { artifacts = found }
      if case .signedOut = read { signedOut() }
    }
  }

  private func signedOut() {
    endSession()
    onSignedOut()
  }

  private func send(_ name: SearchEvent.Name, kind: String?) {
    guard isCurrent() else { return }
    let event = SearchEvent(session: session, event: name, kind: kind)
    Task { await client.record(event) }
  }
}

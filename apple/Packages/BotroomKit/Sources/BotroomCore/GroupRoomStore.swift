import Foundation
import Observation

@MainActor
@Observable
public final class GroupRoomStore {
  public private(set) var summaries: [GroupSummary] = []
  public private(set) var bots: [RosterBot] = []
  public private(set) var choices = GroupChoices()
  public private(set) var loaded = false
  public private(set) var fresh = false
  public private(set) var problem: String?
  public private(set) var cacheWriteFailed = false
  public private(set) var leaving: Set<String> = []
  public var review: WaitingThread?
  private let address: BotroomAddress
  private let cookie: String
  private let partition: String
  private let client: GroupClient
  private let cache: GroupCache
  private let storageBase: URL?
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var generation = 0
  private var active = false
  private var stopped = false
  private var reading = false
  private var pending = false
  private var readsStarted = 0
  private var readAdopted = 0
  @ObservationIgnored private var changes: [String: GroupChangeStore] = [:]
  @ObservationIgnored private var retries: [String: GroupRetryStore] = [:]
  @ObservationIgnored private var newGroup: NewGroupStore?
  @ObservationIgnored private var conversations: [String: GroupConversationStore] = [:]
  @ObservationIgnored private var reactions: [String: MessageInteractionStore] = [:]
  @ObservationIgnored private var recent: [String] = []
  @ObservationIgnored private var marked: [String: String] = [:]

  init(address: BotroomAddress, cookie: String, partition: String, client: GroupClient, cache: GroupCache,
       storageBase: URL?, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address; self.cookie = cookie; self.partition = partition; self.client = client
    self.cache = cache; self.storageBase = storageBase; self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
    if let saved = cache.loadDirectory() { summaries = saved.groups; bots = saved.bots; loaded = true }
  }

  public func read() async {
    guard !stopped, isCurrent() else { return }
    active = true
    pending = true
    guard !reading else { return }
    reading = true
    defer {
      reading = false
      if pending, !stopped, isCurrent(), !Task.isCancelled { Task { await self.read() } }
    }
    while pending, !stopped, isCurrent(), !Task.isCancelled {
      pending = false
      let started = generation
      let ticket = nextRead()
      do {
        let value = try await client.directory(address, cookie: cookie)
        guard started == generation, !stopped, isCurrent(), !Task.isCancelled else { continue }
        adopt(value, ticket: ticket)
      } catch {
        guard started == generation, !stopped, isCurrent(), !Task.isCancelled else { continue }
        fresh = false
        switch error {
        case .signedOut: onSignedOut(); return
        case .offline: problem = "You’re offline. Saved groups are still here."
        case .missing, .staleCursor: problem = "Could not read your groups. Try again."
        case .unavailable(let message): problem = message
        }
      }
    }
  }

  func readBack() async -> PreferenceReply<GroupDirectory> {
    let unread = "Could not read your groups. Try again."
    guard !stopped, isCurrent() else { return .failed(unread) }
    let started = generation
    let ticket = nextRead()
    do {
      let value = try await client.directory(address, cookie: cookie)
      guard started == generation, !stopped, isCurrent() else { return .failed(unread) }
      adopt(value, ticket: ticket)
      return .value(GroupDirectory(groups: summaries, bots: bots, choices: choices))
    } catch {
      switch error {
      case .signedOut: return .signedOut
      case .offline: return .failed("You’re offline. Reconnect and try again.")
      case .missing, .staleCursor: return .failed(unread)
      case .unavailable(let message): return .failed(message)
      }
    }
  }

  private func nextRead() -> Int {
    readsStarted += 1
    return readsStarted
  }

  private func adopt(_ value: GroupDirectory, ticket: Int) {
    guard ticket > readAdopted else { return }
    readAdopted = ticket
    summaries = value.groups; bots = value.bots; choices = value.choices; loaded = true; fresh = true; problem = nil
    for (id, store) in conversations {
      if let group = summaries.first(where: { $0.id == id }) { store.update(group) }
      else { store.membershipLost(); reactions.removeValue(forKey: id)?.invalidate() }
    }
    let saved = cache.saveDirectory(value)
    let retained = cache.retain(groupIds: Set(value.groups.map(\.id)))
    cacheWriteFailed = !saved || !retained
  }

  func setLeaving(_ id: String, _ value: Bool) {
    if value { leaving.insert(id) } else { leaving.remove(id) }
  }

  func start() {
    stopped = false
    for store in changes.values { store.activate() }
    newGroup?.activate()
    follow()
  }
  func follow() {
    guard active, !stopped, isCurrent() else { return }
    Task { await read(); refreshConversations() }
  }
  func stop() {
    stopped = true; fresh = false; generation &+= 1; pending = false
    for store in conversations.values { store.close() }
    for store in changes.values { store.suspend() }
    newGroup?.suspend()
  }
  func endSession() {
    stop()
    for store in retries.values { store.invalidate() }
    changes.removeAll(); retries.removeAll(); newGroup = nil
    for store in conversations.values { store.invalidate() }
    conversations.removeAll(); recent = []
    for store in reactions.values { store.invalidate() }; reactions.removeAll()
    review = nil; summaries = []; bots = []; choices = GroupChoices(); leaving = []; marked = [:]
  }
  func flushDrafts() { for store in conversations.values { store.flushDraft() } }
  func refreshConversations() {
    for store in conversations.values { Task { await store.refresh() } }
  }

  public func markRead(_ id: String) async {
    guard !stopped, isCurrent(), let group = summaries.first(where: { $0.id == id }) else { return }
    let failed = group.roster?.signal == .failure
    guard group.unread > 0 || failed else { marked[id] = nil; return }
    guard let through = conversations[id]?.conversation?.readThrough, marked[id] != "\(through):\(failed)" else { return }
    marked[id] = "\(through):\(failed)"
    let landed = await client.markRead(address, cookie: cookie, groupId: id, through: through)
    guard !stopped, isCurrent() else { return }
    if landed { await read() } else { marked[id] = nil }
  }

  public func interactions(for id: String) -> MessageInteractionStore? {
    guard summaries.contains(where: { $0.id == id }), isCurrent() else { return nil }
    if let held = reactions[id] { return held }
    let made = MessageInteractionStore(chatId: id, address: address, cookie: cookie, partition: partition,
      http: client.http, storageBase: storageBase, scope: .group,
      isCurrent: { [weak self] in self?.isCurrent() == true && self?.summaries.contains(where: { $0.id == id }) == true },
      onSignedOut: onSignedOut)
    reactions[id] = made
    return made
  }

  public func conversation(for id: String) -> GroupConversationStore? {
    guard let group = summaries.first(where: { $0.id == id }), isCurrent() else { return nil }
    recent.removeAll { $0 == id }; recent.append(id)
    for old in recent.dropLast(3) { conversations[old]?.discardHistory() }
    if let held = conversations[id] { return held }
    let made = GroupConversationStore(group: group, address: address, cookie: cookie, partition: partition,
      client: client, storageBase: storageBase, isCurrent: isCurrent, onSignedOut: onSignedOut)
    made.restore(from: cache)
    conversations[id] = made
    return made
  }

  public func changes(for id: String) -> GroupChangeStore {
    if let held = changes[id] { return held }
    let made = GroupChangeStore(groupId: id, directory: self, address: address, cookie: cookie, http: client.http, isCurrent: isCurrent,
                                onSignedOut: onSignedOut)
    changes[id] = made
    return made
  }

  public func retries(for id: String) -> GroupRetryStore {
    if let held = retries[id] { return held }
    let made = GroupRetryStore(groupId: id, address: address, cookie: cookie, client: client, isCurrent: isCurrent, onSignedOut: onSignedOut) { [weak self] in
      await self?.conversations[id]?.refresh()
    }
    retries[id] = made
    return made
  }

  public func startNewGroup() -> NewGroupStore {
    if let newGroup, newGroup.isUnconfirmed { return newGroup }
    let made = NewGroupStore(directory: self, address: address, cookie: cookie, client: client, isCurrent: isCurrent, onSignedOut: onSignedOut)
    newGroup = made
    return made
  }

  public func window(groupId: String, runId: String) async -> GroupWindowRead {
    guard !stopped, isCurrent() else { return .failed }
    do {
      let value = try await client.window(address, cookie: cookie, groupId: groupId, runId: runId)
      return isCurrent() ? .window(value) : .failed
    } catch {
      switch error {
      case .signedOut: if isCurrent() { onSignedOut() }; return .failed
      case .missing: return .nothingSaved
      case .offline, .staleCursor, .unavailable: return .failed
      }
    }
  }
}

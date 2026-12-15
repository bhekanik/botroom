import Foundation

@MainActor
public final class BotProfiles {
  public let newBot: NewBotStore
  public let outputs: BotOutputs
  private let make: Make
  private var stores: [String: BotProfileStore] = [:]
  private var memories: [String: BotMemoryStore] = [:]
  private var libraries: [String: BotLibraryStore] = [:]
  private var works: [String: BotWorkStore] = [:]
  private var requestLists: [String: BotRequestsStore] = [:]
  private var computers: [String: BotComputerStore] = [:]
  private var dreams: [String: BotDreamStore] = [:]
  private var webhookStores: [String: BotWebhooksStore] = [:]
  private var heartbeatStores: [String: BotHeartbeatStore] = [:]
  private var active = true

  struct Make {
    let profile: @MainActor (String) -> BotProfileStore
    let memory: @MainActor (String) -> BotMemoryStore
    let library: @MainActor (String) -> BotLibraryStore
    let work: @MainActor (String) -> BotWorkStore
    let requests: @MainActor (String) -> BotRequestsStore
    let computer: @MainActor (String) -> BotComputerStore
    let dream: @MainActor (String) -> BotDreamStore
    let webhooks: @MainActor (String) -> BotWebhooksStore
    let heartbeat: @MainActor (String) -> BotHeartbeatStore
  }

  init(newBot: NewBotStore, outputs: BotOutputs, make: Make) {
    self.newBot = newBot
    self.outputs = outputs
    self.make = make
  }

  public func store(forBot botId: String) -> BotProfileStore {
    if let held = stores[botId] { return held }
    let made = make.profile(botId)
    if !active { made.suspend() }
    stores[botId] = made
    return made
  }

  public func memory(forBot botId: String) -> BotMemoryStore {
    if let held = memories[botId] { return held }
    let made = make.memory(botId)
    if !active { made.suspend() }
    memories[botId] = made
    return made
  }

  public func library(forBot botId: String) -> BotLibraryStore {
    if let held = libraries[botId] { return held }
    let made = make.library(botId)
    if !active { made.suspend() }
    libraries[botId] = made
    return made
  }

  public func work(forBot botId: String) -> BotWorkStore {
    if let held = works[botId] { return held }
    let made = make.work(botId)
    if !active { made.suspend() }
    works[botId] = made
    return made
  }

  public func requests(forBot botId: String) -> BotRequestsStore {
    if let held = requestLists[botId] { return held }
    let made = make.requests(botId)
    if !active { made.suspend() }
    requestLists[botId] = made
    return made
  }

  public func computer(forBot botId: String) -> BotComputerStore {
    if let held = computers[botId] { return held }
    let made = make.computer(botId)
    if !active { made.suspend() }
    computers[botId] = made
    return made
  }

  public func dream(forBot botId: String) -> BotDreamStore {
    if let held = dreams[botId] { return held }
    let made = make.dream(botId)
    if !active { made.suspend() }
    dreams[botId] = made
    return made
  }

  public func webhooks(forBot botId: String) -> BotWebhooksStore {
    if let held = webhookStores[botId] { return held }
    let made = make.webhooks(botId)
    if !active { made.suspend() }
    webhookStores[botId] = made
    return made
  }

  public func heartbeat(forBot botId: String) -> BotHeartbeatStore {
    if let held = heartbeatStores[botId] { return held }
    let made = make.heartbeat(botId)
    if !active { made.suspend() }
    heartbeatStores[botId] = made
    return made
  }

  func suspend() {
    active = false
    newBot.suspend()
    for store in stores.values { store.suspend() }
    for store in memories.values { store.suspend() }
    for store in libraries.values { store.suspend() }
    for store in works.values { store.suspend() }
    for store in requestLists.values { store.suspend() }
    for store in computers.values { store.suspend() }
    for store in dreams.values { store.suspend() }
    for store in webhookStores.values { store.suspend() }
    for store in heartbeatStores.values { store.suspend() }
  }

  func endSession() {
    suspend()
    outputs.endSession()
    memories.removeAll()
    libraries.removeAll()
    works.removeAll()
    requestLists.removeAll()
    computers.removeAll()
    dreams.removeAll()
    webhookStores.removeAll()
    heartbeatStores.removeAll()
  }

  func activate() {
    active = true
    newBot.activate()
    for store in stores.values { store.activate() }
    for store in memories.values { store.activate() }
    for store in libraries.values { store.activate() }
    for store in works.values { store.activate() }
    for store in requestLists.values { store.activate() }
    for store in computers.values { store.activate() }
    for store in dreams.values { store.activate() }
    for store in webhookStores.values { store.activate() }
    for store in heartbeatStores.values { store.activate() }
  }

  func invalidate() {
    for store in stores.values { Task { await store.invalidate() } }
    for store in memories.values { Task { await store.invalidate() } }
    for store in libraries.values { Task { await store.invalidate() } }
    for store in works.values { Task { await store.invalidate() } }
    for store in requestLists.values { Task { await store.invalidate() } }
    for store in computers.values { Task { await store.invalidate() } }
    for store in dreams.values { Task { await store.invalidate() } }
    for store in webhookStores.values { Task { await store.invalidate() } }
    for store in heartbeatStores.values { Task { await store.invalidate() } }
  }

  func follow(_ event: String) {
    if ["jobs.changed", "cards.changed", "workers.changed", "attention.changed"].contains(event) {
      for store in computers.values { Task { await store.invalidate() } }
      for store in works.values { Task { await store.invalidate() } }
    }
    if ["cards.changed", "transcript.appended", "attention.changed"].contains(event) {
      for store in requestLists.values { Task { await store.invalidate() } }
    }
    if event == "dream.changed" {
      for store in dreams.values { Task { await store.invalidate() } }
    }
    if ["jobs.changed", "attention.changed"].contains(event) {
      for store in heartbeatStores.values { Task { await store.invalidate() } }
    }
    if ["webhooks.changed", "attention.changed"].contains(event) {
      for store in webhookStores.values { Task { await store.invalidate() } }
    }
  }
}

@MainActor
final class BotProfileLinks {
  var chatId: @MainActor (String) -> String? = { _ in nil }
  var context: @MainActor () -> String? = { nil }
  var openChat: @MainActor (String) async -> String? = { _ in nil }
  var changed: @MainActor () async -> Void = {}
  var cleared: @MainActor (String) -> Void = { _ in }
  var transcriptIsEmpty: @MainActor (String) async -> Bool? = { _ in nil }
}

extension BotProfiles {
  convenience init(address: BotroomAddress, cookie: String, http: any HTTPClient, links: BotProfileLinks, isCurrent: @escaping @MainActor () -> Bool,
                   onSignedOut: @escaping @MainActor () -> Void) {
    let access = PanelAccess(address: address, cookie: cookie, http: http)
    self.init(
      newBot: NewBotStore(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut),
      outputs: BotOutputs(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut),
      make: Make(
        profile: { BotProfileStore(botId: $0, address: address, cookie: cookie, http: http, links: links, isCurrent: isCurrent, onSignedOut: onSignedOut) },
        memory: { BotMemoryStore(botId: $0, address: address, cookie: cookie, http: http, chatId: { links.chatId($0) }, isCurrent: isCurrent, onSignedOut: onSignedOut) },
        library: { BotLibraryStore(botId: $0, address: address, cookie: cookie, http: http, context: { links.context() }, isCurrent: isCurrent, onSignedOut: onSignedOut) },
        work: { BotWorkStore(botId: $0, access: access, chatId: { links.chatId($0) }, openChat: { await links.openChat($0) }, isCurrent: isCurrent, onSignedOut: onSignedOut) },
        requests: { BotRequestsStore(botId: $0, access: access, chatId: { links.chatId($0) }, isCurrent: isCurrent, onSignedOut: onSignedOut) },
        computer: { BotComputerStore(botId: $0, access: access, chatId: { links.chatId($0) }, openChat: { await links.openChat($0) }, isCurrent: isCurrent, onSignedOut: onSignedOut) },
        dream: { BotDreamStore(botId: $0, access: access, chatId: { links.chatId($0) }, openChat: { await links.openChat($0) }, isCurrent: isCurrent, onSignedOut: onSignedOut) },
        webhooks: { BotWebhooksStore(botId: $0, access: access, chatId: { links.chatId($0) }, openChat: { await links.openChat($0) }, isCurrent: isCurrent, onSignedOut: onSignedOut) },
        heartbeat: { BotHeartbeatStore(botId: $0, access: access, isCurrent: isCurrent, onSignedOut: onSignedOut) }))
  }
}

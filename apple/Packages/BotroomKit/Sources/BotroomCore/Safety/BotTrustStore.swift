import Foundation
import Observation

@MainActor @Observable
public final class BotTrustStore {
  public let botId: String
  public var value: SafetyWorkspace? { readback.value }
  public var hasChat: Bool { chatId(botId) != nil }
  public var busy: Bool { readback.busy }
  public var readError: String? { readback.error }

  private let readback: PreferenceReadback<SafetyWorkspace>
  private let chatId: @MainActor (String) -> String?
  private var watchers = 0

  init(botId: String, address: BotroomAddress, cookie: String, http: any HTTPClient, chatId: @escaping @MainActor (String) -> String?,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId
    self.chatId = chatId
    readback = PreferenceReadback(unconfirmed: "", isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await SafetyWorkspace.reply(http, address: address, cookie: cookie, chatId: await chatId(botId))
    }
  }

  func suspend() { readback.suspend() }
  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate() } }
  public func refresh() async { await readback.refresh() }

  public func watch() async {
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }
}

@MainActor
public final class SafetyCenter {
  public let policy: PolicyStore
  public let trust: TrustStore
  public let vault: VaultStore
  private let make: @MainActor (String) -> BotTrustStore
  private var readers: [String: BotTrustStore] = [:]
  private var active = true

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, chatId: @escaping @MainActor (String) -> String?,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    policy = PolicyStore(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    trust = TrustStore(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    vault = VaultStore(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    make = { BotTrustStore(botId: $0, address: address, cookie: cookie, http: http, chatId: chatId, isCurrent: isCurrent, onSignedOut: onSignedOut) }
  }

  public func trust(forBot botId: String) -> BotTrustStore {
    if let held = readers[botId] { return held }
    let made = make(botId)
    if !active { made.suspend() }
    readers[botId] = made
    return made
  }

  func suspend() {
    active = false
    policy.suspend(); trust.suspend(); vault.suspend()
    for reader in readers.values { reader.suspend() }
  }

  func activate() {
    active = true
    policy.activate(); trust.activate(); vault.activate()
    for reader in readers.values { reader.activate() }
  }

  func invalidate() {
    Task { await policy.invalidate() }
    Task { await trust.invalidate() }
    Task { await vault.invalidate() }
    for reader in readers.values { Task { await reader.invalidate() } }
  }
}

import Foundation
import Observation

@MainActor
@Observable
public final class AccountStore {
  public enum Phase: Equatable, Sendable {
    case launching
    case signedOut(notice: SignedOutNotice?)
    case needsPermission(ConnectionProfile)
    case signedIn(ConnectionProfile)
    case updateRequired(ConnectionProfile)
  }

  public enum SignedOutNotice: Equatable, Sendable { case sessionEnded }

  public enum Connection: Equatable, Sendable { case live, updating, reconnecting, offline, unreachable }

  public enum AddressCheck: Equatable, Sendable {
    case ok(BotroomAddress)
    case invalid(BotroomAddress.Problem)
    case notBotroom, offline, tlsFailure, unreachable
  }

  public private(set) var phase: Phase = .launching
  private var generation = 0
  public private(set) var connection: Connection = .live
  public private(set) var lastAddress: BotroomAddress?
  public private(set) var pendingConnectAddress: BotroomAddress?
  public private(set) var pendingServerSwitch: BotroomAddress?

  @ObservationIgnored public var willEndSignIn: @MainActor () -> Void = {}
  @ObservationIgnored public var prepareSignOut: (@MainActor (ConnectionProfile) -> (@Sendable (String) async -> Void)?)?
  @ObservationIgnored public var didEnd: (@MainActor (ConnectionProfile) -> Void)?

  private let auth: AuthClient
  private let vault: SessionVault
  private let profiles: ProfileStore
  private let currentBuild: String
  private let allowLoopbackHTTP: Bool
  private let rosterCache: RosterCache

  public init(auth: AuthClient, vault: SessionVault, profiles: ProfileStore, currentBuild: String, allowLoopbackHTTP: Bool,
              rosterCache: RosterCache = RosterCache()) {
    self.rosterCache = rosterCache
    self.auth = auth
    self.vault = vault
    self.profiles = profiles
    self.currentBuild = currentBuild
    self.allowLoopbackHTTP = allowLoopbackHTTP
    lastAddress = profiles.load().lastAddress
  }

  public func launch() async {
    let stored = profiles.load()
    lastAddress = stored.lastAddress
    guard let profile = stored.active,
          (try? vault.read(origin: profile.address.originHeader, accountId: profile.account.id)) != nil else {
      commit(.noStoredSession)
      return
    }
    commit(stored.allowsServices ? .storedSessionFound(profile) : .awaitingPermission(profile))
    await refresh()
  }

  public func restoreStoredSessionIfLaunching() {
    guard phase == .launching else { return }
    let stored = profiles.load()
    lastAddress = stored.lastAddress
    guard let profile = stored.active,
          (try? vault.read(origin: profile.address.originHeader, accountId: profile.account.id)) != nil else {
      return
    }
    commit(stored.allowsServices ? .storedSessionFound(profile) : .awaitingPermission(profile))
  }

  public func refresh() async {
    guard let profile = currentProfile,
          let cookie = try? vault.read(origin: profile.address.originHeader, accountId: profile.account.id) else { return }
    let started = generation
    let result = await auth.check(profile.address, cookie: cookie)
    guard AccountMachine.accepts(started: started, generation: generation, profile: profile, phase: phase) else { return }
    switch result {
    case .valid(let minimumBuild):
      connection = .live
      commit(.sessionConfirmed(profile, needsUpdate: Self.isOlder(currentBuild, than: minimumBuild)))
    case .signedOut:
      connection = .live
      endLocally(profile, notice: .sessionEnded)
    case .offline:
      connection = .offline
    case .notBotroom, .unreachable:
      connection = .unreachable
    }
  }

  public func checkAddress(_ typed: String) async -> AddressCheck {
    let address: BotroomAddress
    do { address = try BotroomAddress.parse(typed, allowLoopbackHTTP: allowLoopbackHTTP) } catch { return .invalid(error) }
    switch await auth.probe(address) {
    case .botroom: return .ok(address)
    case .notBotroom: return .notBotroom
    case .offline: return .offline
    case .tlsFailure: return .tlsFailure
    case .unreachable: return .unreachable
    }
  }

  public func parseScannedServer(_ payload: String) -> Result<BotroomAddress, BotroomAddress.Problem> {
    ServerConnectLink.parseScannedCode(payload, allowLoopbackHTTP: allowLoopbackHTTP)
  }

  @discardableResult
  public func receiveConnectLink(_ url: URL) -> Bool {
    guard let address = ServerConnectLink.parseDeepLink(url, allowLoopbackHTTP: allowLoopbackHTTP) else { return false }
    if let current = phase.profile {
      if current.address != address {
        pendingServerSwitch = address
      }
      return true
    }
    pendingConnectAddress = address
    return true
  }

  public func consumePendingConnectAddress() -> BotroomAddress? {
    defer { pendingConnectAddress = nil }
    return pendingConnectAddress
  }

  public func cancelPendingServerSwitch() {
    pendingServerSwitch = nil
  }

  public func confirmPendingServerSwitch() async {
    guard let next = pendingServerSwitch else { return }
    pendingServerSwitch = nil
    await switchServer(to: next)
  }

  public func accessStatus(_ address: BotroomAddress) async -> AuthClient.AccessInfo? {
    await auth.access(address)
  }

  public func signIn(_ address: BotroomAddress, email: String, password: String) async -> AuthClient.SignInResult {
    let started = generation
    return await adopt(address, await auth.signIn(address, email: email.trimmingCharacters(in: .whitespacesAndNewlines), password: password), started: started)
  }

  public func signIn(_ address: BotroomAddress, code: String, handoff: PasskeyHandoff) async -> AuthClient.SignInResult {
    let started = generation
    return await adopt(address, await auth.exchange(address, code: code, handoff: handoff), started: started)
  }

  private func adopt(_ address: BotroomAddress, _ result: AuthClient.SignInResult, started: Int) async -> AuthClient.SignInResult {
    guard AccountMachine.accepts(started: started, generation: generation, profile: nil, phase: phase) else { return result }
    if case .signedIn(let account, let cookie) = result {
      let profile = ConnectionProfile(address: address, account: account)
      do {
        try vault.write(cookie, origin: address.originHeader, accountId: account.id)
        do {
          try profiles.save(StoredProfiles(active: profile, lastAddress: address))
        } catch {
          try? vault.delete(origin: address.originHeader, accountId: account.id)
          throw error
        }
      } catch {
        return .refused(message: "Botroom couldn’t save your sign-in on this device.")
      }
      lastAddress = address
      connection = .live
      commit(.awaitingPermission(profile))
    }
    return result
  }

  public func serviceRecipients(for profile: ConnectionProfile) async -> [OutsideService]? {
    guard phase == .needsPermission(profile),
          let cookie = try? vault.read(origin: profile.address.originHeader, accountId: profile.account.id) else { return nil }
    let started = generation
    let result = await PreferenceRequest(path: "/api/v1/outside-services", timeout: 8).reply(
      auth.http, address: profile.address, cookie: cookie, unreadable: "Couldn’t load services.",
      decode: ServiceEnvelope<OutsideServices>.decode
    )
    guard started == generation, phase == .needsPermission(profile) else { return nil }
    switch result {
    case .value(let list): return list.recipients
    case .signedOut: endLocally(profile, notice: .sessionEnded)
    case .failed: break
    }
    return nil
  }

  public enum PermissionFailure: Error { case serverUnavailable }

  public func allowServices(for profile: ConnectionProfile) async throws {
    guard phase == .needsPermission(profile) else { return }
    guard let cookie = try vault.read(origin: profile.address.originHeader, accountId: profile.account.id) else {
      endLocally(profile, notice: .sessionEnded)
      return
    }
    let started = generation
    let result = await auth.check(profile.address, cookie: cookie)
    guard started == generation, phase == .needsPermission(profile) else { return }
    switch result {
    case .valid(let minimumBuild):
      try profiles.save(StoredProfiles(active: profile, lastAddress: profile.address, allowServices: true))
      connection = .live
      commit(.signedIn(profile))
      commit(.sessionConfirmed(profile, needsUpdate: Self.isOlder(currentBuild, than: minimumBuild)))
    case .signedOut:
      endLocally(profile, notice: .sessionEnded)
    case .offline, .notBotroom, .unreachable:
      throw PermissionFailure.serverUnavailable
    }
  }

  public func signOut() async {
    await signOutInternal(keepLastAddress: true)
  }

  public func switchServer(to nextAddress: BotroomAddress? = nil) async {
    pendingConnectAddress = nextAddress
    if phase.profile != nil {
      await signOutInternal(keepLastAddress: false)
    } else {
      try? profiles.save(StoredProfiles(active: nil, lastAddress: nil))
      lastAddress = nil
    }
  }

  private func signOutInternal(keepLastAddress: Bool) async {
    guard let profile = phase.profile else { return }
    let cookie = try? vault.read(origin: profile.address.originHeader, accountId: profile.account.id)
    let afterWipe = prepareSignOut?(profile)
    endLocally(profile, notice: nil, keepLastAddress: keepLastAddress)
    if let cookie {
      await afterWipe?(cookie)
      await auth.signOut(profile.address, cookie: cookie)
    }
  }

  public var currentProfile: ConnectionProfile? {
    if case .needsPermission = phase { return nil }
    return phase.profile
  }
  public var storedAddress: BotroomAddress? { currentProfile?.address ?? profiles.load().active?.address ?? lastAddress }

  public func sessionCookie() -> String? {
    guard let profile = currentProfile else { return nil }
    return try? vault.read(origin: profile.address.originHeader, accountId: profile.account.id)
  }

  public func storedSignIn() -> (profile: ConnectionProfile, cookie: String)? {
    let stored = profiles.load()
    guard stored.allowsServices, let profile = stored.active,
          phase == .launching || profile == currentProfile,
          let cookie = try? vault.read(origin: profile.address.originHeader, accountId: profile.account.id) else { return nil }
    return (profile, cookie)
  }

  public func sessionEnded(for profile: ConnectionProfile) {
    guard currentProfile == profile else { return }
    endLocally(profile, notice: .sessionEnded)
  }

  private func endLocally(_ profile: ConnectionProfile, notice: SignedOutNotice?, keepLastAddress: Bool = true) {
    guard case .applied = AccountMachine.transition(phase, .ended(profile, notice: notice)) else { return }
    willEndSignIn()
    if notice == .sessionEnded { rosterCache.wipeRoster(partition: profile.partition) } else { rosterCache.wipe(partition: profile.partition) }
    try? vault.delete(origin: profile.address.originHeader, accountId: profile.account.id)
    let kept = keepLastAddress ? profile.address : nil
    try? profiles.save(StoredProfiles(active: nil, lastAddress: kept))
    lastAddress = kept
    commit(.ended(profile, notice: notice))
    didEnd?(profile)
  }

  private func commit(_ event: AccountEvent) {
    guard case .applied(let next, let bumps) = AccountMachine.transition(phase, event) else { return }
    if bumps { generation += 1 }
    phase = next
  }

  nonisolated static func isOlder(_ build: String, than minimum: String?) -> Bool {
    guard let minimum, let have = Int(build), let need = Int(minimum) else { return false }
    return have < need
  }
}

import Foundation
import Observation

@MainActor
@Observable
public final class AppLockPolicy {
  public enum SceneState: Equatable, Sendable {
    case active
    case inactive
    case background
  }

  public static let storageKey = "botroom.appLock.enabled"

  public private(set) var enabled: Bool
  public private(set) var unlocked: Bool
  public private(set) var authenticating = false
  public private(set) var scene: SceneState = .active
  public private(set) var errorMessage: String?

  public var covered: Bool {
    enabled && (scene != .active || !unlocked)
  }

  @ObservationIgnored public var stateDidChange: (@MainActor () -> Void)?

  @ObservationIgnored private let defaults: UserDefaults
  @ObservationIgnored private let canAuthenticate: @MainActor () -> Bool
  @ObservationIgnored private let authenticate: @MainActor (String) async -> Bool
  @ObservationIgnored private let cancelAuthentication: @MainActor () -> Void
  @ObservationIgnored private var authGeneration = 0

  public init(
    defaults: UserDefaults = .standard,
    canAuthenticate: @escaping @MainActor () -> Bool,
    authenticate: @escaping @MainActor (String) async -> Bool,
    cancelAuthentication: @escaping @MainActor () -> Void = {}
  ) {
    self.defaults = defaults
    self.canAuthenticate = canAuthenticate
    self.authenticate = authenticate
    self.cancelAuthentication = cancelAuthentication
    let stored = defaults.bool(forKey: Self.storageKey)
    self.enabled = stored
    self.unlocked = !stored
  }

  public var isAvailable: Bool {
    canAuthenticate()
  }

  public func enable() async -> Bool {
    errorMessage = nil
    guard canAuthenticate() else {
      errorMessage = "Set up Face ID, Touch ID, or a device passcode in System Settings first."
      stateDidChange?()
      return false
    }
    let ok = await runAuth(reason: "Turn on Botroom app lock")
    guard ok else {
      errorMessage = "Authentication cancelled. App lock was not turned on."
      stateDidChange?()
      return false
    }
    enabled = true
    unlocked = true
    defaults.set(true, forKey: Self.storageKey)
    stateDidChange?()
    return true
  }

  public func disable() {
    authGeneration &+= 1
    cancelAuthentication()
    authenticating = false
    enabled = false
    unlocked = true
    errorMessage = nil
    defaults.set(false, forKey: Self.storageKey)
    stateDidChange?()
  }

  public func sceneChanged(_ next: SceneState) {
    let previous = scene
    scene = next
    if enabled && next == .background {
      unlocked = false
      errorMessage = nil
      if authenticating {
        authGeneration &+= 1
        cancelAuthentication()
        authenticating = false
      }
    }
    if previous != next {
      stateDidChange?()
    }
  }

  @discardableResult
  public func unlock() async -> Bool {
    guard enabled, !unlocked, !authenticating else { return unlocked }
    errorMessage = nil
    let ok = await runAuth(reason: "Unlock Botroom")
    if ok {
      unlocked = true
      errorMessage = nil
    } else if enabled {
      errorMessage = "Tap Unlock to try again."
    }
    stateDidChange?()
    return ok
  }

  private func runAuth(reason: String) async -> Bool {
    authGeneration &+= 1
    let mine = authGeneration
    authenticating = true
    stateDidChange?()
    let ok = await authenticate(reason)
    guard mine == authGeneration else { return false }
    authenticating = false
    return ok
  }
}

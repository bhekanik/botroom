import BotroomCore
import Foundation
import Testing

@MainActor
struct AppLockTests {
  @Test func appLockCoversOnInactiveAndLocksOnBackground() async {
    let suiteName = "botroom.applock.test.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suiteName)!
    defer { defaults.removePersistentDomain(forName: suiteName) }

    var shouldPass = true
    let policy = AppLockPolicy(
      defaults: defaults,
      canAuthenticate: { true },
      authenticate: { _ in shouldPass }
    )
    #expect(policy.enabled == false)
    #expect(policy.covered == false)

    let enabled = await policy.enable()
    #expect(enabled)
    #expect(policy.enabled == true)
    #expect(policy.unlocked == true)
    #expect(policy.covered == false)

    policy.sceneChanged(.inactive)
    #expect(policy.covered == true)
    #expect(policy.unlocked == true)

    policy.sceneChanged(.background)
    #expect(policy.covered == true)
    #expect(policy.unlocked == false)

    policy.sceneChanged(.active)
    #expect(policy.covered == true)

    shouldPass = false
    let failed = await policy.unlock()
    #expect(failed == false)
    #expect(policy.covered == true)
    #expect(policy.errorMessage != nil)

    shouldPass = true
    let succeeded = await policy.unlock()
    #expect(succeeded == true)
    #expect(policy.covered == false)

    policy.disable()
    #expect(policy.enabled == false)
    #expect(policy.covered == false)
  }

  @Test func appLockRefusesEnableWhenDeviceAuthenticationUnavailable() async {
    let suiteName = "botroom.applock.unavail.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suiteName)!
    defer { defaults.removePersistentDomain(forName: suiteName) }

    let policy = AppLockPolicy(
      defaults: defaults,
      canAuthenticate: { false },
      authenticate: { _ in true }
    )
    let ok = await policy.enable()
    #expect(ok == false)
    #expect(policy.enabled == false)
    #expect(policy.errorMessage != nil)
  }
}

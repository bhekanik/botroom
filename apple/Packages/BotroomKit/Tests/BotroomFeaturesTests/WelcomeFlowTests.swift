import BotroomCore
import Testing
@testable import BotroomFeatures

@MainActor
@Suite struct WelcomeFlowTests {
  private let address = try! BotroomAddress.parse("https://botroom.example.com")

  @Test func nextStepRoutesEverySetupModeCorrectly() {
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: true, setupMode: .local, setupEmail: nil)
      ) == .createAccount(address, lockedEmail: nil, setupToken: nil)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: true, setupMode: .tailscale, setupEmail: "owner@example.com")
      ) == .createAccount(address, lockedEmail: "owner@example.com", setupToken: nil)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: .token, setupEmail: nil)
      ) == .setupToken(address)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: .tailscale, setupEmail: nil)
      ) == .setupBlocked(address, .tailscale)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: .local, setupEmail: nil)
      ) == .setupBlocked(address, .local)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: .disabled, setupEmail: nil)
      ) == .setupBlocked(address, .disabled)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: nil, setupEmail: nil)
      ) == .setupBlocked(address, nil)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: false, setup: false, setupMode: .tailscale, setupEmail: nil)
      ) == .signIn(address)
    )
    #expect(WelcomeView.nextStep(for: address, info: nil) == .signIn(address))
  }

  @Test func setupBlockedCopyExplainsEachModeClearly() {
    let tailscale = WelcomeView.setupBlockedCopy(for: .tailscale)
    let local = WelcomeView.setupBlockedCopy(for: .local)
    let disabled = WelcomeView.setupBlockedCopy(for: .disabled)
    let fallback = WelcomeView.setupBlockedCopy(for: nil)
    #expect(tailscale.heading.contains("Tailscale"))
    #expect(local.message.contains("computer running the server"))
    #expect(disabled.heading.contains("turned off"))
    #expect(!fallback.heading.isEmpty && !fallback.message.isEmpty)
  }
}

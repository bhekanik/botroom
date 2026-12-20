import BotroomCore
import Testing
@testable import BotroomFeatures
#if os(iOS)
import MarketplaceKit
#elseif os(macOS)
import StoreKit
#endif

@MainActor
@Suite struct WelcomeFlowTests {
  private let address = try! BotroomAddress.parse("https://botroom.example.com")

  @Test func publicUpdatesGoToTheBotroomListingAndBetaUpdatesStayInTestFlight() {
    #if os(iOS)
    #expect(UpdateDestination.destination(for: .appStore) == .appStore)
    #expect(UpdateDestination.destination(for: nil) == .appStore)
    #expect(UpdateDestination.destination(for: .testFlight) == .testFlight)
    #elseif os(macOS)
    #expect(UpdateDestination.destination(for: .production) == .appStore)
    #expect(UpdateDestination.destination(for: .xcode) == .appStore)
    #expect(UpdateDestination.destination(for: .sandbox) == .testFlight)
    #endif
    #expect(UpdateDestination.appStore.url.absoluteString == "https://apps.apple.com/app/id6834351064")
    #expect(UpdateDestination.testFlight.url.absoluteString == "itms-beta://")
  }

  @Test func nextStepRoutesEverySetupModeCorrectly() {
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: true, setupMode: .local)
      ) == .setupBlocked(address, .local)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: true, setupMode: .tailscale)
      ) == .setupBlocked(address, .tailscale)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: .token)
      ) == .setupBlocked(address, .token)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: .tailscale)
      ) == .setupBlocked(address, .tailscale)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: .local)
      ) == .setupBlocked(address, .local)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: .disabled)
      ) == .setupBlocked(address, .disabled)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: true, setup: false, setupMode: nil)
      ) == .setupBlocked(address, nil)
    )
    #expect(
      WelcomeView.nextStep(
        for: address,
        info: AuthClient.AccessInfo(setupRequired: false, setup: false, setupMode: .tailscale)
      ) == .signIn(address)
    )
    #expect(WelcomeView.nextStep(for: address, info: nil) == .signIn(address))
  }

  @Test func setupBlockedCopyExplainsEachModeClearly() {
    let tailscale = WelcomeView.setupBlockedCopy(for: .tailscale)
    let local = WelcomeView.setupBlockedCopy(for: .local)
    let disabled = WelcomeView.setupBlockedCopy(for: .disabled)
    #expect(WelcomeView.setupBlockedCopy(for: .token).heading.contains("browser"))
    let fallback = WelcomeView.setupBlockedCopy(for: nil)
    #expect(tailscale.heading.contains("Tailscale"))
    #expect(local.message.contains("computer running the server"))
    #expect(disabled.heading.contains("turned off"))
    #expect(!fallback.heading.isEmpty && !fallback.message.isEmpty)
  }
}

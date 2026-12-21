import Testing
@testable import BotroomFeatures

@MainActor @Suite struct SettingsSearchTests {
  private func run(
    _ query: String,
    hasRoom: Bool = true,
    isOwner: Bool = true,
    hasDoctor: Bool = true,
    hasNotifications: Bool = true,
    nerdView: Bool = true,
    hasWhatsNew: Bool = true,
    hasAppLock: Bool = true
  ) -> SettingsSearchResult {
    SettingsSearchIndex.search(
      query,
      hasRoom: hasRoom,
      isOwner: isOwner,
      hasDoctor: hasDoctor,
      hasNotifications: hasNotifications,
      nerdView: nerdView,
      hasWhatsNew: hasWhatsNew,
      hasAppLock: hasAppLock
    )
  }

  @Test func findsNestedToolScreensAndRanksTitleMatchesFirst() {
    let whatsapp = run("whatsapp")
    #expect(whatsapp.items.first?.target == .whatsapp)

    let qr = run("linked devices")
    #expect(qr.items.map(\.target) == [.whatsapp])

    let lights = run("lights")
    #expect(lights.items.map(\.target) == [.homeAssistant])

    let sleep = run("sleep")
    #expect(sleep.items.map(\.target).contains(.appleHealth))
    #expect(sleep.items.map(\.target).contains(.quietHours))

    let gmail = run("gmail")
    #expect(gmail.items.map(\.target) == [.appConnections])
  }

  @Test func respectsVisibilityFlagsAndInlineSections() {
    let memberHousehold = run("household", isOwner: false)
    #expect(memberHousehold.items.isEmpty)

    let noDoctor = run("doctor", hasDoctor: false)
    #expect(noDoctor.items.isEmpty)

    let noAdvanced = run("advanced", nerdView: false)
    #expect(noAdvanced.items.isEmpty)

    let darkMode = run("dark mode")
    #expect(darkMode.showAppearance)

    let lock = run("face id")
    #expect(lock.showAppLock)
    #expect(lock.items.map(\.target).contains(.passkeys))

    let missing = run("zzzz-not-a-setting")
    #expect(missing.isEmpty)
  }
}

#if DEBUG
import BotroomCore
import SwiftUI

struct NativeHomeFixture: View {
  static var requested: Bool { ProcessInfo.processInfo.arguments.contains("--native-home-fixture-origin") }
  @Bindable var account: AccountStore
  let rooms: RoomHub
  @State private var windowRevision = 0

  var body: some View {
    Group {
      if let profile = account.currentProfile {
        if ProcessInfo.processInfo.arguments.contains("--native-home-fixture-welcome") {
          WelcomeView(store: account, notice: nil)
        } else if ProcessInfo.processInfo.arguments.contains("--native-home-fixture-settings") {
          NavigationStack { SettingsView(store: account, profile: profile, room: rooms.room(for: profile)) }
        } else {
          HomeView(store: account, profile: profile, rooms: rooms)
        }
      } else { Color.clear }
    }
    .task {
      if account.phase == .launching { await account.launch() }
      rooms.begin()
    }
    #if os(macOS)
    .background {
      NativeDesignWindow(revision: windowRevision).frame(width: 0, height: 0)
      Button("") { windowRevision &+= 1 }
        .keyboardShortcut("9", modifiers: [.command, .shift]).opacity(0).accessibilityHidden(true)
    }
    #endif
    .onDisappear {
      rooms.room?.endSession()
      Task { await rooms.room?.stop() }
    }
  }
}

public enum NativeHomeFixtureConfiguration {
  public static var requested: Bool { NativeHomeFixture.requested }

  public static func makeAccount(currentBuild: String) throws -> AccountStore {
    let arguments = ProcessInfo.processInfo.arguments
    guard let index = arguments.firstIndex(of: "--native-home-fixture-origin"),
          arguments.indices.contains(index + 1) else { throw ConfigurationError.missingOrigin }
    let address = try BotroomAddress.parse(arguments[index + 1], allowLoopbackHTTP: true)
    guard ["127.0.0.1", "localhost"].contains(address.origin.host ?? "") else { throw ConfigurationError.notLoopback }
    let accountIndex = arguments.firstIndex(of: "--native-home-fixture-account")
    let accountId = accountIndex.flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } ?? "native-design-fixture"
    let profile = ConnectionProfile(address: address,
      account: Account(id: accountId, name: "Alex Morgan", email: "design@example.com"))
    let vault = MemorySessionVault()
    try vault.write("design-only", origin: address.originHeader, accountId: profile.account.id)
    return AccountStore(auth: AuthClient(), vault: vault,
                        profiles: MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address, allowServices: true)),
                        currentBuild: currentBuild, allowLoopbackHTTP: true)
  }

  private enum ConfigurationError: Error { case missingOrigin, notLoopback }
}
#endif

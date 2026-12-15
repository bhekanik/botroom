import Foundation
import Observation

@MainActor
@Observable
public final class RoomHub {
  public private(set) var room: RoomStore?

  private let account: AccountStore
  private let makeRoom: @MainActor (ConnectionProfile, String) -> RoomStore
  @ObservationIgnored private var watching: Task<Void, Never>?
  @ObservationIgnored private var endingRoom: Task<Void, Never>?

  public convenience init(account: AccountStore) {
    self.init(account: account) { [weak account] profile, cookie in
      RoomStore(profile: profile, cookie: cookie, isCurrent: { account?.currentProfile == profile && account?.sessionCookie() == cookie }) {
        account?.sessionEnded(for: profile)
      }
    }
  }

  init(account: AccountStore, makeRoom: @escaping @MainActor (ConnectionProfile, String) -> RoomStore) {
    self.account = account
    self.makeRoom = makeRoom
    account.willEndSignIn = { [weak self] in
      guard let self, let ended = self.room else { return }
      self.room = nil
      ended.endSession()
      let previous = self.endingRoom
      self.endingRoom = Task { await previous?.value; await ended.stop() }
    }
  }

  public func room(for profile: ConnectionProfile) -> RoomStore? {
    room?.profile == profile ? room : nil
  }

  public func begin() {
    guard watching == nil else { return }
    watching = Task { [weak self] in
      guard let self else { return }
      if self.account.phase == .launching { await self.account.launch() }
      await self.watch()
    }
  }

  private func watch() async {
    while !Task.isCancelled {
      await sync()
      await withCheckedContinuation { (resume: CheckedContinuation<Void, Never>) in
        withObservationTracking { _ = account.phase } onChange: { resume.resume() }
      }
    }
  }

  func sync() async {
    while true {
      await endingRoom?.value
      let wanted = signedIn
      if room?.profile == wanted { return }
      let old = room
      room = nil
      await old?.stop()
      guard signedIn == wanted else { continue }
      guard let wanted, let cookie = account.sessionCookie() else { return }
      let next = makeRoom(wanted, cookie)
      room = next
      await next.start()
    }
  }

  private var signedIn: ConnectionProfile? {
    if case .signedIn(let profile) = account.phase { profile } else { nil }
  }
}

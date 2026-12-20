import Foundation

enum AccountEvent: Equatable, Sendable {
  case storedSessionFound(ConnectionProfile)
  case awaitingPermission(ConnectionProfile)
  case noStoredSession
  case sessionConfirmed(ConnectionProfile, needsUpdate: Bool)
  case signedIn(ConnectionProfile)
  case ended(ConnectionProfile, notice: AccountStore.SignedOutNotice?)
}

enum AccountTransition: Equatable, Sendable {
  case applied(AccountStore.Phase, bumpsGeneration: Bool)
  case refused(AccountRefusal)
}

enum AccountRefusal: Equatable, Sendable { case notTheSignedInProfile }

extension AccountStore.Phase {
  var profile: ConnectionProfile? {
    switch self {
    case .signedIn(let profile), .updateRequired(let profile), .needsPermission(let profile): profile
    case .launching, .signedOut: nil
    }
  }
}

enum AccountMachine {
  static func transition(_ phase: AccountStore.Phase, _ event: AccountEvent) -> AccountTransition {
    switch event {
    case .storedSessionFound(let profile): return .applied(.signedIn(profile), bumpsGeneration: false)
    case .awaitingPermission(let profile): return .applied(.needsPermission(profile), bumpsGeneration: true)
    case .noStoredSession: return .applied(.signedOut(notice: nil), bumpsGeneration: false)
    case .sessionConfirmed(let profile, let needsUpdate):
      guard phase.profile == profile else { return .refused(.notTheSignedInProfile) }
      if case .needsPermission = phase { return .refused(.notTheSignedInProfile) }
      return .applied(needsUpdate ? .updateRequired(profile) : .signedIn(profile), bumpsGeneration: false)
    case .signedIn(let profile): return .applied(.signedIn(profile), bumpsGeneration: true)
    case .ended(let profile, let notice):
      guard phase.profile == profile else { return .refused(.notTheSignedInProfile) }
      return .applied(.signedOut(notice: notice), bumpsGeneration: true)
    }
  }

  static func accepts(started: Int, generation: Int, profile: ConnectionProfile?, phase: AccountStore.Phase) -> Bool {
    started == generation && (profile == nil || phase.profile == profile)
  }
}

import Foundation
import Testing
@testable import BotroomCore

@Suite struct AccountTransitionsTests {
  static let address = try! BotroomAddress.parse("botroom.example.com")
  static let mine = ConnectionProfile(address: address, account: Account(id: "u1", name: "BK", email: "bk@example.com"))
  static let other = ConnectionProfile(address: address, account: Account(id: "u2", name: "Other", email: "o@example.com"))

  @Test func aLate401ForAnOldAccountCannotEndANewerSignIn() {
    let newer = AccountStore.Phase.signedIn(Self.other)
    #expect(AccountMachine.transition(newer, .ended(Self.mine, notice: .sessionEnded)) == .refused(.notTheSignedInProfile))
    #expect(AccountMachine.transition(.signedIn(Self.mine), .ended(Self.mine, notice: .sessionEnded)) == .applied(.signedOut(notice: .sessionEnded), bumpsGeneration: true))
    #expect(AccountMachine.transition(.updateRequired(Self.mine), .ended(Self.mine, notice: nil)) == .applied(.signedOut(notice: nil), bumpsGeneration: true))
    #expect(AccountMachine.transition(.signedOut(notice: nil), .ended(Self.mine, notice: .sessionEnded)) == .refused(.notTheSignedInProfile))
  }
}

import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct PasskeyTests {
  private let address = try! BotroomAddress.parse("room.example.com")
  private let person = Account(id: "u1", name: "Alex", email: "alex@example.com")

  @Test func theChallengeIsTheS256OfTheVerifier() {
    let handoff = PasskeyHandoff(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", state: "s1")
    #expect(handoff.challenge == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    #expect(handoff.link(address).absoluteString == "https://room.example.com/app-sign-in?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&state=s1")
    let fresh = PasskeyHandoff()
    #expect(fresh.verifier.count == 43 && fresh.challenge.count == 43 && fresh.state.count == 22)
    #expect(PasskeyHandoff().state != fresh.state)
    #expect(!"\(fresh)".contains(fresh.verifier) && !String(reflecting: fresh).contains(fresh.verifier))
  }

  @Test func onlyAnAnswerForThisStateCounts() {
    let handoff = PasskeyHandoff(verifier: "v", state: "s1")
    #expect(handoff.answer(URL(string: "botroom://signed-in?code=abc&state=s1")!) == .code("abc"))
    #expect(handoff.answer(URL(string: "botroom://signed-in?state=s1")!) == .cancelled)
    #expect(handoff.answer(URL(string: "botroom://signed-in?code=abc&state=s2")!) == .foreign)
    #expect(handoff.answer(URL(string: "botroom://signed-in?code=abc")!) == .foreign)
    #expect(handoff.answer(URL(string: "botroom://elsewhere?code=abc&state=s1")!) == .foreign)
    #expect(handoff.answer(URL(string: "https://signed-in?code=abc&state=s1")!) == .foreign)
    #expect(handoff.answer(URL(string: "botroom://signed-in?code=a&code=b&state=s1")!) == .foreign)
    #expect(handoff.answer(URL(string: "botroom://signed-in?code=a&state=s1&state=s1")!) == .foreign)
  }

  @Test func registrationHasItsOwnCallbackAndKeepsTheSelectedAccount() {
    let handoff = PasskeyHandoff(verifier: "v", state: "s1")
    let link = URLComponents(url: handoff.link(address, addPasskeyFor: "account-1"), resolvingAgainstBaseURL: false)
    #expect(link?.queryItems?.first { $0.name == "addPasskeyFor" }?.value == "account-1")
    #expect(handoff.registrationAdded(URL(string: "botroom://passkey-registration?state=s1&added=true")!))
    #expect(!handoff.registrationAdded(URL(string: "botroom://passkey-registration?state=s1")!))
    #expect(!handoff.registrationAdded(URL(string: "botroom://passkey-registration?state=s2&added=true")!))
    #expect(!handoff.registrationAdded(URL(string: "botroom://signed-in?state=s1&added=true")!))
    #expect(!handoff.registrationAdded(URL(string: "botroom://passkey-registration?state=s1&added=true&added=false")!))
  }

  @Test func theExchangeSendsTheVerifierWithOriginAndNoCookie() async {
    let server = TokenServer(lists: [[]], made: .ok("x"), user: "u1")
    let handoff = PasskeyHandoff(verifier: "the-verifier", state: "s1")
    let result = await AuthClient(http: server).exchange(address, code: "good", handoff: handoff)
    #expect(result == .signedIn(person, cookie: "fresh-cookie"))
    let sent = await server.requests.last
    #expect(sent?.value(forHTTPHeaderField: "Origin") == "https://room.example.com")
    #expect(sent?.value(forHTTPHeaderField: "Cookie") == nil)
    #expect(await server.bodies.last == #"{"code":"good","verifier":"the-verifier"}"#)
    #expect(await AuthClient(http: server).exchange(address, code: "used", handoff: handoff) == .refused(message: PasskeyHandoff.expired))
  }

  @Test func aPasskeyGivesTheTokenSheetItsOwnSession() async {
    let server = TokenServer(lists: [[]], made: .ok("x"), user: "u1")
    let store = AccessTokensStore(ServiceFixtures.account(server))
    let session = FreshSession()
    #expect(await store.signIn(person, code: "good", handoff: PasskeyHandoff(), session: session) == nil)
    #expect(await store.signIn(person, code: "used", handoff: PasskeyHandoff(), session: session) == PasskeyHandoff.expired)
    await store.end(session)
    #expect(await server.cookies("/api/auth/sign-out") == ["fresh-cookie"])
  }

  @Test func aPasskeyForAnotherAccountIsRefusedAndItsSessionEnds() async {
    let server = TokenServer(lists: [[]], made: .ok("x"), user: "u2")
    let store = AccessTokensStore(ServiceFixtures.account(server))
    #expect(await store.signIn(person, code: "good", handoff: PasskeyHandoff(), session: FreshSession()) == AccessTokensStore.otherAccount)
    #expect(await server.cookies("/api/auth/sign-out") == ["fresh-cookie"])
  }

  @Test func theAppNamesItselfToTheServer() {
    let words = AppUserAgent.make(version: "1.4", system: OperatingSystemVersion(majorVersion: 27, minorVersion: 0, patchVersion: 1))
    #if os(macOS)
    #expect(words == "Botroom/1.4 (Mac; macOS 27.0)")
    #else
    #expect(words == "Botroom/1.4 (iPhone; iOS 27.0)")
    #endif
  }
}

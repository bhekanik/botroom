import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["BOTROOM_REAL_AUTH_ORIGIN"] != nil))
struct RealPasskeyTests {
  private let email = "owner@example.test"
  private let password = "correct horse battery"
  private let http = URLSessionHTTPClient()

  private func address() throws -> BotroomAddress {
    try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_AUTH_ORIGIN"]), allowLoopbackHTTP: true)
  }

  private func signIn(_ address: BotroomAddress) async throws -> (Account, String) {
    guard case .signedIn(let account, let cookie) = await AuthClient(http: http).signIn(address, email: email, password: password) else {
      throw Failure("The password sign-in failed.")
    }
    return (account, cookie)
  }

  private func handoff(_ address: BotroomAddress, sheet: String, keys: PasskeyHandoff) async throws -> String {
    var request = URLRequest(url: address.url("/api/auth/app-handoff"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue("\(address.sessionCookieName)=\(sheet)", forHTTPHeaderField: "Cookie")
    request.httpBody = try JSONEncoder().encode(["challenge": keys.challenge, "state": keys.state])
    let reply = try await http.send(request)
    #expect(reply.status == 200, "\(String(decoding: reply.body, as: UTF8.self))")
    struct Code: Decodable { let code: String }
    return try JSONDecoder().decode(Code.self, from: reply.body).code
  }

  private func account(_ address: BotroomAddress, cookie: String) -> ServiceAccount {
    ServiceAccount(address: address, cookie: cookie, http: http, isCurrent: { true }, onSignedOut: {})
  }

  @Test func aCodeFromTheSheetSignsTheAppInOnce() async throws {
    let address = try address()
    let (person, sheet) = try await signIn(address)
    let keys = PasskeyHandoff()
    let code = try await handoff(address, sheet: sheet, keys: keys)
    guard case .signedIn(let account, let cookie) = await AuthClient(http: http).exchange(address, code: code, handoff: keys) else {
      Issue.record("The exchange failed."); return
    }
    #expect(account == person && cookie != sheet)
    #expect(await AuthClient(http: http).check(address, cookie: sheet) == .signedOut, "The sheet's session ends.")
    #expect(await AuthClient(http: http).exchange(address, code: code, handoff: keys) == .refused(message: PasskeyHandoff.expired))

    let devices = SignedInDevicesStore(self.account(address, cookie: cookie))
    await devices.page.refresh()
    let mine = try #require(devices.devices, "\(devices.page.problem?.message ?? "")")
    #if os(macOS)
    #expect(mine.first?.label == "Mac · Botroom app" && mine.first?.current == true)
    #else
    #expect(mine.first?.label == "iPhone · Botroom app" && mine.first?.current == true)
    #endif
    let (_, other) = try await signIn(address)
    await devices.page.refresh()
    let leaving = try #require(devices.devices?.filter { !$0.current }.max { $0.createdAt < $1.createdAt })
    #expect(await devices.signOut(leaving))
    #expect(await AuthClient(http: http).check(address, cookie: other) == .signedOut)
    #expect(devices.devices?.contains { $0.id == leaving.id } == false)
    await AuthClient(http: http).signOut(address, cookie: cookie)
  }

  @Test func aPasskeyGivesTheTokenSheetItsOwnSession() async throws {
    let address = try address()
    let (person, app) = try await signIn(address)
    let (_, sheet) = try await signIn(address)
    let keys = PasskeyHandoff()
    let code = try await handoff(address, sheet: sheet, keys: keys)
    let tokens = AccessTokensStore(self.account(address, cookie: app))
    await tokens.page.refresh()
    let session = FreshSession()
    #expect(await tokens.signIn(person, code: code, handoff: keys, session: session) == nil)
    var made = NewAccessToken()
    made.name = "Passkey check \(UUID().uuidString.prefix(4))"
    guard case .made(let shown) = await tokens.make(made, bots: [], session: session) else { Issue.record("No token."); return }
    await tokens.end(session)
    let token = try #require(tokens.page.value?.first { $0.name == shown.name })
    #expect(await tokens.revoke(token))
    await AuthClient(http: http).signOut(address, cookie: app)
  }

  struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
  }
}

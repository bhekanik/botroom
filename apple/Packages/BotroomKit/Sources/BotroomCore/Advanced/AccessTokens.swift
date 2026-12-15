import Foundation
import Observation

public struct AccessToken: Equatable, Identifiable, Sendable, Decodable {
  public let id: String
  public let name: String
  let scopes: [String]
  let bots: [String]?
  let expires: Double
  let lastUsed: Double?

  public func line(_ names: [String: String], now: Date = .now) -> String {
    [scopeWords, botWords(names), usedWords(now), expiryWords(now)].joined(separator: " · ")
  }

  var scopeWords: String {
    switch (scopes.contains("read"), scopes.contains("chat")) {
    case (true, true): "Read and chat"
    case (true, false): "Read"
    case (false, true): "Chat"
    case (false, false): "No access"
    }
  }

  func botWords(_ names: [String: String]) -> String {
    guard let bots else { return "All bots" }
    let named = bots.compactMap { names[$0] }
    if named.isEmpty { return "No bots left" }
    return named.count <= 2 ? named.joined(separator: ", ") : "\(named.prefix(2).joined(separator: ", ")) and \(named.count - 2) more"
  }

  func usedWords(_ now: Date) -> String {
    guard let lastUsed else { return "Never used" }
    let seconds = max(0, Int(now.timeIntervalSince1970 - lastUsed / 1000))
    if seconds < 60 { return "Used just now" }
    func unit(_ count: Int, _ word: String) -> String { "Used \(count) \(word)\(count == 1 ? "" : "s") ago" }
    return seconds < 3600 ? unit(seconds / 60, "minute") : seconds < 86_400 ? unit(seconds / 3600, "hour") : unit(seconds / 86_400, "day")
  }

  func expiryWords(_ now: Date) -> String {
    let date = Date(timeIntervalSince1970: expires / 1000)
    return "\(date <= now ? "Expired" : "Expires") \(date.formatted(.dateTime.day().month(.abbreviated)))"
  }
}

public struct NewAccessToken: Equatable, Sendable {
  public enum Scope: String, CaseIterable, Identifiable, Sendable {
    case readAndChat, read, chat
    public var id: String { rawValue }
    public var label: String {
      switch self {
      case .readAndChat: "Read and chat"
      case .read: "Read only"
      case .chat: "Chat only"
      }
    }
    var scopes: [String] {
      switch self {
      case .readAndChat: ["chat", "read"]
      case .read: ["read"]
      case .chat: ["chat"]
      }
    }
  }

  public static let days: [(value: Int, label: String)] = [(7, "7 days"), (1, "1 day"), (30, "30 days")]
  public static let nameLimit = 60

  public var name = ""
  public var scope = Scope.readAndChat
  public var allBots = true
  public var chosen: Set<String> = []
  public var days = 7

  public init() {}

  public func isReady(_ bots: [String]) -> Bool { !trimmedName.isEmpty && (allBots || bots.contains(where: chosen.contains)) }

  var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  func botIds(_ bots: [String]) -> [String]? { allBots ? nil : bots.filter(chosen.contains) }
}

public struct ShownOnceToken: Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
  public let name: String
  private let value: String

  init(name: String, value: String) { self.name = name; self.value = value }

  public func reveal() -> String { value }
  public var description: String { "ShownOnceToken" }
  public var debugDescription: String { description }
  public var customMirror: Mirror { Mirror(self, children: [:]) }
}

public enum TokenMade: Sendable {
  case made(ShownOnceToken), signInAgain, failed(String), dropped
}

@MainActor
public final class FreshSession: CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
  fileprivate var cookie: String?
  fileprivate var ended = false

  public init() {}

  public nonisolated var description: String { "FreshSession" }
  public nonisolated var debugDescription: String { description }
  public nonisolated var customMirror: Mirror { Mirror(self, children: [:]) }
}

@MainActor @Observable
public final class AccessTokensStore {
  public static func revokeKey(_ id: String) -> String { "revoke:\(id)" }
  public static let empty = "A token lets a script or another app read and chat as you, without your password. It cannot approve a card or change a setting."
  public static let signInHelp = "A new token needs a sign-in from the last five minutes. This keeps a stolen session from making one."
  public static let shownOnce = "This is the only time you can see it. Copy it now and keep it private. If you lose it, revoke it and make another."
  static let otherAccount = "That sign-in is for another account."

  public let page: ServicePage<[AccessToken]>
  public private(set) var making = false
  public private(set) var lostName: String?
  private let account: ServiceAccount
  private var unsettled: Unsettled?
  private var sending: Unsettled?
  @ObservationIgnored private var attempts = 0
  private static let path = "/api/v1/tokens"

  private struct Unsettled { let name: String; let scopes: [String]; let before: Set<String> }

  init(_ account: ServiceAccount) {
    self.account = account
    page = ServicePage(account: account, path: Self.path, unreadable: "Couldn’t load your tokens. Try again.") { body in
      struct Wire: Decodable { let tokens: [AccessToken] }
      return ServiceEnvelope<Wire>.decode(body)?.tokens
    }
  }

  func suspend() {
    page.suspend(); attempts &+= 1
    if making, let sending { unsettled = sending }
    making = false; sending = nil
  }

  public static func lostWords(_ name: String) -> String { "Botroom made \(name), but its value didn’t arrive. Revoke it and make another." }

  public func forgetLost() { lostName = nil }

  public var mustCheck: Bool { unsettled != nil }

  public func checkAgain() async {
    await page.refresh()
    settle()
  }

  public func signedInRecently() async -> Bool {
    struct Access: Decodable { let recentSignIn: Bool? }
    var request = URLRequest(url: account.address.url("/api/access"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(account.address.sessionCookieName)=\(account.cookie)", forHTTPHeaderField: "Cookie")
    guard let result = try? await account.http.send(request), result.status == 200 else { return false }
    return (try? JSONDecoder().decode(Access.self, from: result.body))?.recentSignIn ?? false
  }

  public func signIn(_ person: Account, entry: SecretEntry, session: FreshSession) async -> String? {
    let password = entry["password"]
    entry.clear()
    guard account.isCurrent(), !password.isEmpty else { return nil }
    return await adopt(await AuthClient(http: account.http).signIn(account.address, email: person.email, password: password), person: person, session: session)
  }

  public func signIn(_ person: Account, code: String, handoff: PasskeyHandoff, session: FreshSession) async -> String? {
    guard account.isCurrent() else { return nil }
    return await adopt(await AuthClient(http: account.http).exchange(account.address, code: code, handoff: handoff), person: person, session: session)
  }

  private func adopt(_ result: AuthClient.SignInResult, person: Account, session: FreshSession) async -> String? {
    switch result {
    case .signedIn(let signedIn, let cookie):
      let previous = session.cookie
      session.cookie = cookie
      if let previous { await AuthClient(http: account.http).signOut(account.address, cookie: previous) }
      guard signedIn.id == person.id, account.isCurrent(), !session.ended else {
        await end(session)
        return signedIn.id == person.id ? nil : Self.otherAccount
      }
      return nil
    case .refused(let message): return message
    case .rateLimited: return "Too many tries. Wait a minute, then try again."
    case .tlsFailure: return "Couldn’t verify this server’s security certificate."
    case .notBotroom, .offline, .unreachable: return "Couldn’t reach Botroom. Try again."
    }
  }

  public func end(_ session: FreshSession) async {
    session.ended = true
    guard let cookie = session.cookie else { return }
    session.cookie = nil
    await AuthClient(http: account.http).signOut(account.address, cookie: cookie)
  }

  public func make(_ token: NewAccessToken, bots: [String], session: FreshSession) async -> TokenMade {
    struct Body: Encodable { let name: String; let scopes: [String]; let bots: [String]?; let days: Int }
    struct Made: Decodable { let name: String; let token: String }
    guard !making, unsettled == nil, page.canChange, page.pending == nil, token.isReady(bots), let before = page.value,
          let request = PreferenceRequest.service(Self.path, Body(name: token.trimmedName, scopes: token.scope.scopes, bots: token.botIds(bots), days: token.days)) else { return .dropped }
    attempts &+= 1
    let started = attempts
    let attempt = Unsettled(name: token.trimmedName, scopes: token.scope.scopes.sorted(), before: Set(before.map(\.id)))
    making = true; lostName = nil; sending = attempt
    defer { if attempts == started { making = false; sending = nil } }
    let reply = await request.serverReply(account.http, address: account.address, cookie: session.cookie ?? account.cookie)
    guard attempts == started, account.isCurrent() else { return .dropped }
    switch reply {
    case .ok(let body):
      if let made = ServiceEnvelope<Made>.decode(body) {
        await page.refresh()
        return .made(ShownOnceToken(name: made.name, value: made.token))
      }
    case .botroomError(let status, let code, let message):
      if status == 403 { return .signInAgain }
      if status == 401 || code == "auth_required" {
        if session.cookie != nil { return .signInAgain }
        account.onSignedOut()
        return .dropped
      }
      if status < 500, code != "outcome_unknown" { return .failed(message) }
    default: break
    }
    unsettled = attempt
    await page.refresh()
    guard attempts == started, account.isCurrent() else { return .dropped }
    if settle() { return .dropped }
    return .failed(unsettled == nil ? "Botroom didn’t make the token. Try again." : ServicePage<[AccessToken]>.unconfirmed)
  }

  @discardableResult public func revoke(_ token: AccessToken) async -> Bool {
    await page.change(Self.revokeKey(token.id), .service("\(Self.path)/\(PreferenceRequest.part(token.id))/revoke"), decode: { _ in true }, adopt: { _ in nil }) { _, now in
      !now.contains { $0.id == token.id }
    } != nil
  }

  public func revokeProblem(_ token: AccessToken) -> String? { page.error(for: Self.revokeKey(token.id)).map { "Couldn’t revoke \(token.name): \($0)" } }

  @discardableResult private func settle() -> Bool {
    guard let unsettled, page.fresh, let now = page.value else { return false }
    self.unsettled = nil
    guard let made = now.first(where: { !unsettled.before.contains($0.id) && $0.name == unsettled.name && $0.scopes.sorted() == unsettled.scopes }) else { return false }
    lostName = made.name
    return true
  }
}

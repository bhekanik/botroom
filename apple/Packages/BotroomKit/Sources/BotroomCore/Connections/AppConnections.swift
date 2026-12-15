import Foundation
import Observation

public enum GoogleService: String, CaseIterable, Identifiable, Sendable {
  case calendar, drive, gmail, docs, sheets
  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .calendar: "Calendar"
    case .drive: "Drive"
    case .gmail: "Gmail"
    case .docs: "Docs"
    case .sheets: "Sheets"
    }
  }

  public var help: String {
    switch self {
    case .calendar: "Read and create events"
    case .drive: "Search files"
    case .gmail: "Read, send and organise email"
    case .docs: "Read and create documents"
    case .sheets: "Read and update spreadsheets"
    }
  }
}

public struct AppConnection: Equatable, Identifiable, Sendable, Decodable {
  struct SignIn: Equatable, Sendable, Decodable { let startedAt: Double; let services: [String]? }

  public let id: String
  public let label: String
  public let reconnecting: Bool
  let identity: String?
  let state: String
  let access: [String]?
  let pendingSignIn: SignIn?

  private static let permissions = [
    "gmail_read": "Read Gmail", "gmail_send": "Send Gmail", "gmail_modify": "Organise Gmail", "calendar_read": "Read Calendar", "calendar_write": "Create Calendar events",
    "drive_search": "Search Drive", "docs_read": "Read Docs", "docs_write": "Create Docs", "sheets_read": "Read Sheets", "sheets_write": "Update Sheets",
  ]
  private static let states = ["pending", "ready", "needs_reconnect", "removing", "superseded"]

  public var isPending: Bool { state == "pending" }
  public var isReady: Bool { state == "ready" }
  public var needsReconnect: Bool { state == "needs_reconnect" }
  public var isSigningIn: Bool { isPending || reconnecting }
  public var hasIdentity: Bool { identity != nil }

  public var isDescribed: Bool {
    Self.states.contains(state) && (access ?? []).allSatisfy { Self.permissions[$0] != nil }
      && (pendingSignIn?.services ?? []).allSatisfy { GoogleService(rawValue: $0) != nil }
  }

  public var accessWords: String? {
    guard isReady, let access else { return nil }
    return access.isEmpty ? "No permissions granted" : "Access: \(access.compactMap { Self.permissions[$0] }.joined(separator: ", "))"
  }

  public var services: Set<GoogleService> {
    Set(GoogleService.allCases.filter { service in access?.contains { $0.hasPrefix(service.rawValue + "_") } == true })
  }

  public func startedWords(_ locale: Locale = .current, zone: TimeZone = .current) -> String? {
    guard let pendingSignIn else { return nil }
    var style = Date.FormatStyle(date: .omitted, time: .standard).month(.abbreviated).day()
    style.locale = locale
    style.timeZone = zone
    let started = "Started \(Date(timeIntervalSince1970: pendingSignIn.startedAt / 1000).formatted(style))"
    let asked = GoogleService.allCases.filter { pendingSignIn.services?.contains($0.rawValue) == true }.map(\.label)
    return asked.isEmpty ? started : "Requested \(asked.joined(separator: ", ")) · \(started)"
  }
}

public struct AppPermissions: Equatable, Sendable, Decodable {
  public let mode: String
  public let capabilities: String
  public let note: String
  public let canReauthorize: Bool
  public let manageUrl: String?

  public var manageURL: URL? {
    manageUrl.flatMap(AppConnectionsStore.signInURL)
  }
}

public struct ConnectedApp: Equatable, Identifiable, Sendable, Decodable {
  public let id: String
  public let name: String
  public let permissions: AppPermissions?
  public let connections: [AppConnection]

  private static let legacyGoogle: Set<String> = ["gmail", "googlecalendar", "googledrive", "googlesheets", "googledocs"]
  public var isGoogle: Bool { id == "googlesuper" }
  public var canConnect: Bool { !Self.legacyGoogle.contains(id) }
  public var title: String { canConnect ? name : "Earlier \(name) connections" }
  public var connectWords: String { "\((isGoogle ? connections.contains(where: \.hasIdentity) : !connections.isEmpty) ? "Connect another" : "Connect") \(name)" }

  public func title(of connection: AppConnection) -> String {
    if connection.isPending { return isGoogle ? "Google sign-in pending" : "New \(name) account" }
    return connection.label
  }

  public func noAddress(_ connection: AppConnection) -> String? {
    !connection.isPending && !connection.hasIdentity ? "\(name) doesn’t share the account’s address." : nil
  }

  public func status(of connection: AppConnection) -> String {
    if isGoogle, connection.isPending { return "Your email address will appear here after you finish signing in with Google." }
    if connection.reconnecting { return "Finish signing in again in the browser." }
    switch connection.state {
    case "pending": return "Finish signing in in the browser."
    case "ready": return "Connected"
    case "needs_reconnect": return canConnect ? "Sign in again so your bots can use it." : "Use Connect Google to sign in again."
    case "superseded": return "Replaced by a Google connection. Your bots no longer use this sign-in."
    default: return "Removal did not finish. Bots can no longer use it."
    }
  }

  public var manageURL: URL? { permissions?.manageURL }

  public func canReconnect(_ connection: AppConnection) -> Bool {
    !connection.isSigningIn && canConnect
      && (connection.needsReconnect || (connection.isReady && (isGoogle || permissions?.canReauthorize == true)))
  }

  public func reconnectLabel(for connection: AppConnection) -> String {
    guard connection.isReady else { return "Reconnect" }
    return isGoogle ? "Manage access" : "Reauthorize"
  }

  public func permissionLines(for connection: AppConnection) -> [String] {
    guard connection.isReady, let permissions else { return [] }
    return [permissions.capabilities, permissions.note]
  }

  public func removeTitle(_ connection: AppConnection) -> String { "Remove \(connection.label)?" }
  public var removeMessage: String {
    "Your bots stop using this \(name) account straight away, and its sign-in is deleted from the connection service. Your other accounts stay connected. Nothing in the account itself is deleted."
  }
}

public struct AppConnections: Equatable, Sendable, Decodable {
  public let available: Bool
  public let notice: String
  public let apps: [ConnectedApp]

  public var isWaiting: Bool { apps.contains { $0.connections.contains(where: \.isSigningIn) } }

  func connection(_ id: String) -> AppConnection? { apps.lazy.flatMap(\.connections).first { $0.id == id } }
  func app(_ id: String) -> ConnectedApp? { apps.first { $0.id == id } }
}

@MainActor @Observable
public final class AppConnectionsStore {
  public struct SignInLink: Equatable, Sendable {
    public let connectionId: String
    public let url: URL
  }

  public enum Key {
    public static func connect(_ app: String) -> String { "connect:\(app)" }
    public static func reconnect(_ id: String) -> String { "reconnect:\(id)" }
    public static func cancel(_ id: String) -> String { "cancel:\(id)" }
    public static func remove(_ id: String) -> String { "remove:\(id)" }
    public static let check = "check"
  }

  public static let bounds = "Your own bots can read these accounts when you talk to them privately. Other people’s bots and shared conversations never use them. When a bot wants to send, create or change something, you see the exact change on a card and choose Send or Run once. Nothing is sent without your approval."
  public static let servicesHelp = "Google will ask you to approve access to the services you choose."
  public static let badLink = "This sign-in link isn’t one the app opens. Cancel it and use the web."
  static let removed = "Removed. Your bots can no longer use it."

  public let page: ServicePage<AppConnections>
  public private(set) var notice: String?
  public private(set) var link: SignInLink?
  public var value: AppConnections? { page.value }
  private static let path = "/api/v1/managed-connections"

  init(_ account: ServiceAccount) {
    page = ServicePage(account: account, path: Self.path, unreadable: "Your apps could not load.", decode: ServiceEnvelope<AppConnections>.decode)
  }

  func suspend() { page.suspend() }

  func forgetLink() { link = nil }

  public func link(for connection: AppConnection) -> URL? { link?.connectionId == connection.id && connection.isSigningIn ? link?.url : nil }

  public func connect(_ app: ConnectedApp, services: Set<GoogleService> = []) async -> URL? {
    guard app.canConnect, app.isGoogle != services.isEmpty else { return nil }
    let before = Set(value?.app(app.id)?.connections.map(\.id) ?? [])
    return await send(Key.connect(app.id), Change(action: "connect", app: app.id, services: app.isGoogle ? Self.list(services) : nil)) { _, now in
      now.app(app.id)?.connections.contains { !before.contains($0.id) && $0.isPending } ?? false
    }
  }

  public func reconnect(_ connection: AppConnection, in app: ConnectedApp, services: Set<GoogleService> = []) async -> URL? {
    guard app.canConnect, app.isGoogle != services.isEmpty else { return nil }
    let started = connection.pendingSignIn?.startedAt
    return await send(Key.reconnect(connection.id), Change(action: "reconnect", connectionId: connection.id, services: app.isGoogle ? Self.list(services) : nil)) { _, now in
      now.connection(connection.id).map { $0.reconnecting && (!connection.reconnecting || $0.pendingSignIn?.startedAt != started) } ?? false
    }
  }

  public func check() async {
    _ = await send(Key.check, Change(action: "check")) { $0 != $1 }
  }

  public func cancel(_ connection: AppConnection) async {
    _ = await send(Key.cancel(connection.id), Change(action: "cancel", connectionId: connection.id)) { _, now in
      now.connection(connection.id).map { !$0.isSigningIn } ?? true
    }
  }

  public func remove(_ connection: AppConnection) async {
    _ = await send(Key.remove(connection.id), Change(action: "remove", connectionId: connection.id), removing: true) { _, now in
      now.connection(connection.id).map { $0.state == "removing" } ?? true
    }
  }

  private struct Change: Encodable {
    let action: String
    var app: String?
    var connectionId: String?
    var services: [String]?
  }

  struct Receipt: Decodable, Sendable {
    struct Connect: Decodable, Sendable { let connectionId: String; let url: String }
    let view: AppConnections
    let connect: Connect?
    let notice: String?
  }

  private func send(_ key: String, _ change: Change, removing: Bool = false, landed: @escaping (AppConnections, AppConnections) -> Bool) async -> URL? {
    guard let result = await page.change(key, .service(Self.path, change, timeout: 120), decode: ServiceEnvelope<Receipt>.decode, adopt: { $0.view }, landed: landed) else { return nil }
    notice = result.receipt?.notice ?? (removing && value?.connection(change.connectionId ?? "") == nil ? Self.removed : nil)
    guard let connect = result.receipt?.connect else {
      if key != Key.check { link = nil }
      return nil
    }
    guard let url = Self.signInURL(connect.url) else {
      link = nil
      page.report(Self.badLink, on: key)
      return nil
    }
    link = SignInLink(connectionId: connect.connectionId, url: url)
    return url
  }

  nonisolated static func signInURL(_ text: String) -> URL? {
    guard let parts = URLComponents(string: text), parts.scheme == "https", parts.host?.isEmpty == false, parts.user == nil, parts.password == nil else { return nil }
    return parts.url
  }

  private static func list(_ services: Set<GoogleService>) -> [String] { GoogleService.allCases.filter(services.contains).map(\.rawValue) }
}

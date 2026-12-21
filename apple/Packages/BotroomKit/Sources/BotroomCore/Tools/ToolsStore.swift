import Foundation
import Observation

public struct GoogleApps: Equatable, Sendable {
  let connected: [String]

  private static let apps = [("googlecalendar", "Calendar", "calendar_read"), ("googledrive", "Drive", "drive_search"),
                             ("googlesheets", "Sheets", "sheets_read"), ("googledocs", "Docs", "docs_read")]

  static func decode(_ body: Data) -> GoogleApps? {
    struct Connection: Decodable { let state: String; let access: [String]? }
    struct App: Decodable { let id: String; let connections: Lenient<Connection> }
    struct Wire: Decodable { let apps: Lenient<App> }
    guard let rows = ServiceEnvelope<Wire>.decode(body)?.apps.rows else { return nil }
    return GoogleApps(connected: apps.filter { id, _, access in
      rows.contains { app in
        app.connections.rows.contains { $0.state == "ready" && (app.id == id || (app.id == "googlesuper" && $0.access?.contains(access) == true)) }
      }
    }.map(\.1))
  }

  var words: String { connected.isEmpty ? "App connections: not connected" : "App connections: \(connected.joined(separator: ", ")) connected" }
}

@MainActor @Observable
public final class ToolsStore {
  public let workspace: ServicePage<ServicesWorkspace>
  public let google: ServicePage<GoogleApps>
  public let pages: ServicePage<Int>
  public static let expiryChoices = [7, 30, 90]
  public static let expiry = "expiry"

  private let account: ServiceAccount
  private var checks = 0

  init(_ account: ServiceAccount) {
    self.account = account
    workspace = ServicePage(account: account, path: "/api/v1/workspace?transcript=none", unreadable: "Couldn’t load your tools", decode: ServicesWorkspace.decode)
    google = ServicePage(account: account, path: "/api/v1/managed-connections", unreadable: "Couldn’t check", decode: GoogleApps.decode)
    pages = ServicePage(account: account, path: "/api/v1/page-settings", unreadable: "Could not read your page settings. Check again.") { body in
      struct Wire: Decodable { let expiryDays: Int }
      return ServiceEnvelope<Wire>.decode(body)?.expiryDays
    }
  }

  func suspend() { workspace.suspend(); google.suspend(); pages.suspend(); checks &+= 1 }

  public var googleOnComputers: String { workspace.value?.googleOnComputers ?? "On your computer: checking…" }
  public var googleApps: String { google.value?.words ?? "App connections: \(google.problem == nil ? "checking…" : "couldn’t check")" }

  public func keepPages(_ days: Int, context: String?) async {
    struct Body: Encodable { let context: String; let expiryDays: Int }
    guard let context, days != pages.value, Self.expiryChoices.contains(days) else { return }
    await pages.change(Self.expiry, .service("/api/v1/page-settings", Body(context: context, expiryDays: days))) { $1 == days }
  }

  public static func recheckable(_ check: ServicesWorkspace.ConnectorCheck) -> Bool { ["drive", "calendar", "sheets"].contains(check.service) }

  public static func accountKey(_ account: ServicesWorkspace.CheckAccount) -> String { "check:\(account.id)" }

  @discardableResult public func recheck(_ account: ServicesWorkspace.CheckAccount) async -> Bool {
    struct Body: Encodable { let workerId: String; let email: String; let service: String }
    struct Checked: Decodable { let code: String }
    let key = Self.accountKey(account)
    var confirmed = true
    for check in account.checks where Self.recheckable(check) {
      let body = Body(workerId: check.workerId, email: check.email, service: check.service)
      let result = await workspace.change(key, .service("/api/v1/connectors/check", body), decode: ServiceEnvelope<Checked>.decode, adopt: { _ in nil }) { _, now in
        !now.checks.contains { $0.id == check.id }
      }
      guard let result else { return false }
      if let code = result.receipt?.code, code != "ok" { confirmed = false }
    }
    if !confirmed { workspace.report("This check did not confirm the connection. Follow the steps above, then check again.", on: key) }
    return confirmed
  }

  @discardableResult public func dismiss(_ account: ServicesWorkspace.CheckAccount) async -> Bool {
    struct Body: Encodable { let workerId: String; let email: String }
    struct Dismissed: Decodable { let dismissed: Int }
    let result = await workspace.change(Self.accountKey(account), .service("/api/v1/connectors/check/dismiss", Body(workerId: account.workerId, email: account.email)),
                                        decode: ServiceEnvelope<Dismissed>.decode, adopt: { _ in nil }) { _, now in
      !now.checkAccounts.contains { $0.id == account.id }
    }
    return result != nil
  }
}

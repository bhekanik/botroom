import Foundation
import Observation

public struct SignedInDevice: Equatable, Identifiable, Sendable, Decodable {
  public let id: String
  public let current: Bool
  public let label: String
  let createdAt: Double
  let lastActiveAt: Double
  public let push: Bool

  public func help(now: Date = .now, calendar: Calendar = .current) -> String {
    let first: String = current ? "This device" : Self.activeWords(lastActiveAt, now: now, calendar: calendar)
    return push ? "\(first) · Gets notifications" : first
  }

  static func activeWords(_ lastActiveAt: Double, now: Date, calendar: Calendar) -> String {
    let then = calendar.startOfDay(for: Date(timeIntervalSince1970: lastActiveAt / 1000))
    let days = max(0, calendar.dateComponents([.day], from: then, to: calendar.startOfDay(for: now)).day ?? 0)
    return days == 0 ? "Active today" : days == 1 ? "Active yesterday" : "Active \(days) days ago"
  }
}

@MainActor @Observable
public final class SignedInDevicesStore {
  public static let help = "Each place you’re signed in. Sign out one you no longer use or have lost."
  public static let signOutBody = "It stops getting notifications and must sign in again to use Botroom."
  public static let alreadySignedOut = "That device was already signed out."
  public static func signOutTitle(_ label: String) -> String { "Sign out \(label)?" }
  public static func signOutKey(_ id: String) -> String { "sign-out:\(id)" }

  public let page: ServicePage<[SignedInDevice]>
  public private(set) var notice: String?
  private static let path = "/api/v1/account/sessions"

  init(_ account: ServiceAccount) {
    page = ServicePage(account: account, path: Self.path, unreadable: "Couldn’t load your devices. Try again.") { body in
      struct Wire: Decodable { let sessions: [SignedInDevice] }
      return ServiceEnvelope<Wire>.decode(body)?.sessions
    }
  }

  public var devices: [SignedInDevice]? {
    page.value.map { $0.sorted { ($0.current ? 1 : 0, $0.lastActiveAt) > ($1.current ? 1 : 0, $1.lastActiveAt) } }
  }

  @discardableResult public func signOut(_ device: SignedInDevice) async -> Bool {
    guard !device.current else { return false }
    notice = nil
    struct Revoked: Decodable { let revoked: Bool }
    let receipt = await page.change(Self.signOutKey(device.id), .service("\(Self.path)/\(PreferenceRequest.part(device.id))/revoke"),
                                    decode: { ServiceEnvelope<Revoked>.decode($0)?.revoked }, adopt: { _ in nil }) { _, now in
      !now.contains { $0.id == device.id }
    }
    if receipt?.receipt == false { notice = Self.alreadySignedOut }
    return receipt != nil
  }

  public func problem(_ device: SignedInDevice) -> String? { page.error(for: Self.signOutKey(device.id)) }

  func suspend() { page.suspend() }
}

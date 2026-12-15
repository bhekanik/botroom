import Foundation

public enum PageVisibility: String, CaseIterable, Sendable {
  case owner, household, network

  public var label: String {
    switch self {
    case .owner: "Only you"
    case .household: "Your household"
    case .network: "Anyone on this network"
    }
  }
  public var short: String {
    switch self {
    case .owner: "Only you"
    case .household: "Household"
    case .network: "This network"
    }
  }
  public var help: String {
    switch self {
    case .owner: "After you sign in"
    case .household: "Any account in this workspace"
    case .network: "No sign-in. For a television or a guest’s phone"
    }
  }
  public static let networkOff = "Not available on the public address"
}

public struct BotPage: Equatable, Identifiable, Sendable {
  public enum Status: Equatable, Sendable { case live, expired, deleted }
  public let id: String
  public let title: String
  public let visibility: PageVisibility
  public let keep: Bool
  public let expiresAt: Date?
  public let updated: Date?
  public let link: String
  public let status: Status
  public var fromCall: String? = nil

  public var shown: Bool { status != .deleted && !title.isEmpty }
  public var url: URL? { TranscriptOutput.webLink(link) }

  public func expiry(now: Date = .now, zone: TimeZone = .current, locale: Locale = .current) -> String {
    if status == .expired { return expiresAt.map { "Expired \(Self.day($0, zone, locale: locale))" } ?? "Expired" }
    guard !keep, let expiresAt else { return "Kept" }
    let left = expiresAt.timeIntervalSince(now)
    if left <= 0 { return "Expires today" }
    let days = Int((left / 86_400).rounded(.up))
    if days <= 1 { return "Expires tomorrow" }
    return days < 7 ? "Expires in \(days) days" : "Expires \(Self.day(expiresAt, zone, locale: locale))"
  }

  public func line(now: Date = .now, zone: TimeZone = .current, locale: Locale = .current) -> String {
    status == .expired ? expiry(now: now, zone: zone, locale: locale) : "\(visibility.short) · \(expiry(now: now, zone: zone, locale: locale))"
  }

  private static func day(_ date: Date, _ zone: TimeZone, locale: Locale = .current) -> String {
    var style = Date.FormatStyle(timeZone: zone).day().month(.abbreviated).locale(locale)
    style.timeZone = zone
    return date.formatted(style)
  }

  static func decode(_ row: [String: Any]) -> BotPage? {
    guard let id = JSON.string(row["id"]), let title = row["title"] as? String, let keep = row["keep"] as? Bool, let link = row["link"] as? String else { return nil }
    let status: Status = switch row["removedReason"] as? String {
    case "expired": .expired
    case "deleted": .deleted
    default: .live
    }
    return BotPage(id: id, title: title, visibility: PageVisibility(rawValue: row["visibility"] as? String ?? "") ?? .owner, keep: keep,
                   expiresAt: JSON.date(row["expiresAt"]), updated: JSON.date(row["updated"]), link: link, status: status,
                   fromCall: JSON.string(row["fromCall"]))
  }
}

public struct BotPages: Equatable, Sendable {
  public let pages: [BotPage]
  public let networkAllowed: Bool

  public var shown: [BotPage] { pages.filter(\.shown) }

  static func decode(_ body: Data) -> BotPages? {
    guard let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any], let data = root["data"] as? [String: Any],
          data["pages"] is [Any], let allowed = data["networkAllowed"] as? Bool else { return nil }
    return BotPages(pages: JSON.objects(data["pages"]).compactMap(BotPage.decode), networkAllowed: allowed)
  }

  static func one(_ body: Data) -> BotPage? {
    guard let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
          let page = (root["data"] as? [String: Any])?["page"] as? [String: Any] else { return nil }
    return BotPage.decode(page)
  }
}

public enum PageChange: Equatable, Sendable {
  case visibility(PageVisibility)
  case keep(Bool)
  case delete

  var path: String {
    switch self {
    case .visibility: "visibility"
    case .keep: "keep"
    case .delete: "delete"
    }
  }

  var failure: String? {
    switch self {
    case .visibility: "Couldn’t change who can open this page."
    case .keep(let keep): keep ? "Couldn’t keep this page." : "Couldn’t let this page expire."
    case .delete: nil
    }
  }

  func landed(_ page: BotPage?) -> Bool {
    switch self {
    case .visibility(let next): page?.visibility == next
    case .keep(let keep): page?.keep == keep
    case .delete: page == nil || page?.status == .deleted
    }
  }
}

struct PageChangeBody: Encodable, Sendable {
  let context: String
  var visibility: String?
  var keep: Bool?

  init(_ change: PageChange, context: String) {
    self.context = context
    switch change {
    case .visibility(let next): visibility = next.rawValue
    case .keep(let next): keep = next
    case .delete: break
    }
  }
}

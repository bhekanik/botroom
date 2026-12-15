import Foundation
import Observation

@MainActor @Observable
public final class QuietHoursStore {
  public enum Key { public static let change = "quiet-hours" }

  public let page: ServicePage<WorkspaceQuietHours>
  public var value: WorkspaceQuietHours? { page.value }

  private static let path = "/api/v1/settings/quiet-hours"

  private struct Body: Encodable, Sendable {
    let windows: [QuietWindow]
    let expectedRevision: Int
  }

  init(_ account: ServiceAccount) {
    page = ServicePage(account: account, path: Self.path, unreadable: "Couldn’t load quiet hours. Check again.", decode: ServiceEnvelope<WorkspaceQuietHours>.decode)
  }

  @discardableResult public func add(_ window: QuietWindow) async -> Bool {
    guard let held = value else { return false }
    return await save(held.windows + [window], from: held)
  }

  @discardableResult public func remove(at index: Int) async -> Bool {
    guard let held = value, held.windows.indices.contains(index) else { return false }
    var windows = held.windows
    windows.remove(at: index)
    return await save(windows, from: held)
  }

  private func save(_ windows: [QuietWindow], from held: WorkspaceQuietHours) async -> Bool {
    await page.change(Key.change, .service(Self.path, Body(windows: windows, expectedRevision: held.revision))) { before, now in
      now.revision > before.revision && now.windows == windows
    }
  }
}

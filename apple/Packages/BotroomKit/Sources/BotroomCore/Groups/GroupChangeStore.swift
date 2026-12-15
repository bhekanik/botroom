import BotroomContract
import Foundation
import Observation

@MainActor @Observable
public final class GroupChangeStore {
  public let groupId: String
  public private(set) var sending: GroupChange?
  public private(set) var notice: String?
  public var problem: String? { readback.error }
  public var busy: Bool { readback.busy }
  public var fresh: Bool { readback.fresh }
  public var canChange: Bool { readback.canChange }
  public var isSignedOut: Bool { readback.signedOut }

  public static let nameLimit = 80
  private let directory: GroupRoomStore
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let readback: PreferenceReadback<GroupDirectory>

  init(groupId: String, directory: GroupRoomStore, address: BotroomAddress, cookie: String, http: any HTTPClient,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.groupId = groupId
    self.directory = directory
    self.address = address
    self.cookie = cookie
    self.http = http
    readback = PreferenceReadback(unconfirmed: "Could not confirm your change. Check again before changing this group.",
                                  isCurrent: isCurrent, onSignedOut: onSignedOut) { [weak directory] in
      await directory?.readBack() ?? .failed("Could not read your groups. Try again.")
    }
  }

  func suspend() { readback.suspend(); sending = nil; notice = nil }

  func activate() {
    readback.activate()
    Task { await readback.invalidate() }
  }

  public func refresh() async { await readback.refresh() }

  @discardableResult
  public func make(_ change: GroupChange, done: String? = nil) async -> Bool {
    guard canChange, let group = directory.summaries.first(where: { $0.id == groupId }) else { return false }
    if change.landed(in: group) { return true }
    guard let body = try? change.body(operationId: CommandClient.newOperationId()) else { return false }
    let path = "/api/v1/groups/\(CommandClient.part(groupId))/\(change.action)"
    sending = change
    notice = nil
    if change == .leave { directory.setLeaving(groupId, true) }
    let outcome = await readback.save {
      await PreferenceRequest(path: path, body: body).reply(http, address: address, cookie: cookie,
                                                             unreadable: "Could not read Botroom's response. Check again.") { data in
        (try? JSONDecoder().decode(Components.Schemas.GroupChangedEnvelope.self, from: data)) == nil ? nil : true
      }
    } adopt: { _ in nil } landed: { [groupId] in change.landed(in: $0.groups.first { $0.id == groupId }) }
    sending = nil
    switch outcome {
    case .saved, .readBack:
      notice = done
      return true
    case .refused, .unconfirmed, .dropped:
      if change == .leave { directory.setLeaving(groupId, false) }
      return false
    }
  }
}

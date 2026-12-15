import Foundation
import Observation

@MainActor
@Observable
public final class NotificationSettingsStore {
  public struct Bot: Identifiable, Equatable, Sendable {
    public let id: String
    public let name: String
    public let face: FaceRecord?
    public var muted: Bool
    public var callOnNeedsYou: Bool
  }

  public enum Notice: Equatable, Sendable {
    case muteFailed(botName: String)
    case callsFailed
    case testSent
    case testFailed
    case unavailable
  }

  public private(set) var bots: [Bot] = []
  public private(set) var callsOn = false
  public private(set) var hasLoaded = false
  public private(set) var notice: Notice?
  public private(set) var testing = false

  private let profile: ConnectionProfile
  private let cookie: String
  private let roster: RosterClient
  private let client: NotificationsClient
  private let callsClient: CallsClient
  private let records: DeviceRecordStore
  private let makeOperationId: () -> String
  private let onSignedOut: @MainActor () -> Void

  public init(profile: ConnectionProfile, cookie: String, roster: RosterClient = RosterClient(), client: NotificationsClient = NotificationsClient(),
              callsClient: CallsClient = CallsClient(), records: DeviceRecordStore = DeviceRecordStore(), makeOperationId: @escaping () -> String = { UUID().uuidString.lowercased() },
              onSignedOut: @escaping @MainActor () -> Void) {
    self.profile = profile
    self.cookie = cookie
    self.roster = roster
    self.client = client
    self.callsClient = callsClient
    self.records = records
    self.makeOperationId = makeOperationId
    self.onSignedOut = onSignedOut
  }

  public var isRegistered: Bool { records.load(partition: profile.partition) != nil }

  public func load() async {
    switch await roster.read(profile.address, cookie: cookie) {
    case .snapshot(let snapshot):
      callsOn = snapshot.callsOn
      bots = snapshot.bots.map { Bot(id: $0.id, name: $0.name, face: $0.face, muted: $0.notificationsMuted == true, callOnNeedsYou: $0.callOnNeedsYou == true) }
      hasLoaded = true
    case .signedOut:
      onSignedOut()
    case .notBotroom, .offline, .unreachable:
      hasLoaded = true
    }
  }

  public func setCallsOn(_ on: Bool) async {
    guard callsOn != on else { return }
    callsOn = on
    notice = nil
    switch await callsClient.setAccountCalls(on, operationId: makeOperationId(), at: profile.address, cookie: cookie) {
    case .success(let held):
      callsOn = held
    case .failure(.signedOut):
      callsOn = !on
      onSignedOut()
    case .failure:
      callsOn = !on
      notice = .callsFailed
    }
  }

  public func setBotCalls(_ onNeedsYou: Bool, botId: String) async {
    guard let index = bots.firstIndex(where: { $0.id == botId }), bots[index].callOnNeedsYou != onNeedsYou else { return }
    bots[index].callOnNeedsYou = onNeedsYou
    notice = nil
    let result = await callsClient.setBotCalls(onNeedsYou, botId: botId, operationId: makeOperationId(), at: profile.address, cookie: cookie)
    guard let now = bots.firstIndex(where: { $0.id == botId }) else { return }
    switch result {
    case .success(let held):
      bots[now].callOnNeedsYou = held
    case .failure(.signedOut):
      bots[now].callOnNeedsYou = !onNeedsYou
      onSignedOut()
    case .failure:
      bots[now].callOnNeedsYou = !onNeedsYou
      notice = .callsFailed
    }
  }

  public func setMuted(_ muted: Bool, botId: String) async {
    guard let index = bots.firstIndex(where: { $0.id == botId }), bots[index].muted != muted else { return }
    bots[index].muted = muted
    notice = nil
    let result = await client.setMuted(muted, botId: botId, operationId: makeOperationId(), at: profile.address, cookie: cookie)
    guard let now = bots.firstIndex(where: { $0.id == botId }) else { return }
    switch result {
    case .success(let held):
      bots[now].muted = held
    case .failure(.signedOut):
      bots[now].muted = !muted
      onSignedOut()
    case .failure:
      bots[now].muted = !muted
      notice = .muteFailed(botName: bots[now].name)
    }
  }

  public func sendTest() async {
    guard let record = records.load(partition: profile.partition) else { notice = .testFailed; return }
    testing = true
    defer { testing = false }
    switch await client.test(deviceId: record.id, at: profile.address, cookie: cookie) {
    case .success(true): notice = .testSent
    case .success(false): notice = .testFailed
    case .failure(.signedOut): onSignedOut()
    case .failure(.unavailable): notice = .unavailable
    case .failure: notice = .testFailed
    }
  }

  public func clearNotice() { notice = nil }
}

import BotroomCore
import BotroomDesign
import BotroomFaceStills
import Foundation
import Intents
import Observation
import UserNotifications
#if os(iOS)
import UIKit
#else
import AppKit
#endif

@MainActor
@Observable
public final class NotificationCoordinator: NSObject {
  public static let approvalCategory = "approval"
  public static let policyCategory = "policy"
  public static let settingCategory = "setting"
  public static let questionCategory = "question"
  public static let replyCategory = "reply"
  public static let openCategory = "open"
  enum Action {
    static let runOnce = "RUN_ONCE"
    static let dontRun = "DONT_RUN"
    static let approvePolicy = "APPROVE_POLICY"
    static let denyPolicy = "DENY_POLICY"
    static let applySetting = "APPLY_SETTING"
    static let dismissSetting = "DISMISS_SETTING"
    static let reply = "REPLY"
    static let markRead = "MARK_READ"
    static let open = "OPEN"
  }

  public private(set) var permission: NotificationPermission = .notDetermined
  public private(set) var showsPriming = false
  public private(set) var hasVoipToken = false
  public var pendingLink: DeepLink?
  public var pendingNotification: PushPayload?
  public var visibleBotId: String? {
    didSet {
      if visibleBotId != oldValue, visibleBotId != nil {
        Task { await pruneForVisible() }
      }
    }
  }
  public var visibleChatId: String? {
    didSet {
      if visibleChatId != oldValue, visibleChatId != nil {
        Task { await pruneForVisible() }
      }
    }
  }
  @ObservationIgnored public var onPrefetch: ((DeepLink) -> Void)?
  @ObservationIgnored public var onPrefetchPayload: ((PushPayload) -> Void)?
  public private(set) var optedOut: Bool {
    didSet { defaults.set(optedOut, forKey: Keys.optedOut) }
  }
  #if os(macOS)
  public let macPresence = MacPresenceMonitor()
  #endif

  @ObservationIgnored private let account: AccountStore
  @ObservationIgnored private let registrar: PushRegistrar
  @ObservationIgnored private let answerer: ApprovalAnswerer
  @ObservationIgnored private let defaults: UserDefaults
  @ObservationIgnored private var token: Data?
  @ObservationIgnored private var voipToken: String?
  private var center: UNUserNotificationCenter { .current() }

  enum Keys {
    static let optedOut = "notifications.optedOut"
    static let priming = "notifications.priming"
  }

  public init(account: AccountStore, target: PushTarget, defaults: UserDefaults = .standard) {
    self.account = account
    self.registrar = PushRegistrar(target: target)
    self.answerer = ApprovalAnswerer()
    self.defaults = defaults
    self.optedOut = defaults.bool(forKey: Keys.optedOut)
    super.init()
  }

  public private(set) static weak var installed: NotificationCoordinator?

  public func install() {
    Self.installed = self
    center.delegate = self
    let runOnce = UNNotificationAction(identifier: Action.runOnce, title: Copy.runOnce, options: [.authenticationRequired])
    let dontRun = UNNotificationAction(identifier: Action.dontRun, title: Copy.dontRun, options: [.authenticationRequired, .destructive])
    let approvePolicy = UNNotificationAction(identifier: Action.approvePolicy, title: "Approve", options: [.authenticationRequired])
    let denyPolicy = UNNotificationAction(identifier: Action.denyPolicy, title: "Deny", options: [.authenticationRequired, .destructive])
    let applySetting = UNNotificationAction(identifier: Action.applySetting, title: "Apply", options: [.authenticationRequired])
    let dismissSetting = UNNotificationAction(identifier: Action.dismissSetting, title: "Not now", options: [.authenticationRequired])
    let reply = UNTextInputNotificationAction(
      identifier: Action.reply,
      title: "Reply",
      options: [.authenticationRequired],
      textInputButtonTitle: "Send",
      textInputPlaceholder: "Write a reply…"
    )
    let markRead = UNNotificationAction(identifier: Action.markRead, title: "Mark as read", options: [])
    let open = UNNotificationAction(identifier: Action.open, title: Copy.open, options: [.foreground])
    center.setNotificationCategories([
      UNNotificationCategory(identifier: Self.approvalCategory, actions: [runOnce, dontRun, open], intentIdentifiers: []),
      UNNotificationCategory(identifier: Self.policyCategory, actions: [approvePolicy, denyPolicy, open], intentIdentifiers: []),
      UNNotificationCategory(identifier: Self.settingCategory, actions: [applySetting, dismissSetting, open], intentIdentifiers: []),
      UNNotificationCategory(identifier: Self.questionCategory, actions: [reply, open], intentIdentifiers: []),
      UNNotificationCategory(identifier: Self.replyCategory, actions: [reply, markRead, open], intentIdentifiers: []),
      UNNotificationCategory(identifier: Self.openCategory, actions: [open], intentIdentifiers: []),
    ])
    account.prepareSignOut = { [registrar] profile in
      guard let record = registrar.record(for: profile) else { return nil }
      return { cookie in
        await registrar.remove(record, profile: profile, cookie: cookie)
        if registrar.record(for: profile) != nil {
          await MainActor.run { CallCoordinator.installed?.setVoipPushesEnabled(false) }
        }
      }
    }
    account.didEnd = { [weak self] profile in self?.clearForSignOut(profile) }
    #if os(macOS)
    macPresence.start()
    #endif
  }

  public func refresh() async {
    let settings = await center.notificationSettings()
    permission = switch settings.authorizationStatus {
    case .authorized, .provisional, .ephemeral: .granted
    case .denied: .denied
    default: .notDetermined
    }
    if permission != .notDetermined { showsPriming = false }
    if permission == .granted { await pruneExpired() }
    guard let profile = account.currentProfile, let cookie = account.sessionCookie() else { return }
    switch permission {
    case .granted where !optedOut:
      registerWithSystem()
    case .granted, .denied:
      await registrar.unregister(profile: profile, cookie: cookie)
    case .notDetermined:
      break
    }
  }

  public func requestPermission() async {
    _ = try? await center.requestAuthorization(options: [.alert, .badge])
    optedOut = false
    showsPriming = false
    await refresh()
  }

  public var isOn: Bool { permission == .granted && !optedOut }

  public func setOn(_ on: Bool) async {
    optedOut = !on
    if on, permission == .notDetermined {
      await requestPermission()
    } else {
      await refresh()
    }
  }

  public func didRegister(token: Data) {
    self.token = token
    Task { await registerToken() }
  }

  public func didRegisterVoipToken(_ hex: String?) {
    voipToken = hex
    hasVoipToken = hex != nil
    Task { await registerToken() }
  }

  public func registeredDeviceId(for profile: ConnectionProfile) -> String? {
    registrar.record(for: profile)?.id
  }

  private func registerToken() async {
    guard let token, !optedOut, let profile = account.currentProfile, let cookie = account.sessionCookie() else { return }
    if case .failure(.signedOut) = await registrar.register(token: token, voipToken: voipToken, profile: profile, cookie: cookie) {
      account.sessionEnded(for: profile)
    }
  }

  private func registerWithSystem() {
    #if os(iOS)
    UIApplication.shared.registerForRemoteNotifications()
    #else
    NSApplication.shared.registerForRemoteNotifications()
    #endif
  }

  public func noteSend() {
    guard !showsPriming else { return }
    showsPriming = PrimingPolicy.showsRow(permission: permission, record: primingRecord, now: .now)
  }

  public func primingLater() {
    primingRecord = PrimingPolicy.later(primingRecord, now: .now)
    showsPriming = false
  }

  private var primingRecord: PrimingRecord {
    get { defaults.data(forKey: Keys.priming).flatMap { try? JSONDecoder().decode(PrimingRecord.self, from: $0) } ?? PrimingRecord() }
    set { defaults.set(try? JSONEncoder().encode(newValue), forKey: Keys.priming) }
  }

  public func roomChanged(
    attentionCount: Int?,
    waitingBots: Set<String>,
    activeCards: Set<String>? = nil,
    unreadChats: Set<String>? = nil
  ) async {
    guard permission == .granted, let attentionCount else { return }
    try? await center.setBadgeCount(attentionCount)
    let delivered = await center.deliveredNotifications().map {
      ($0.request.identifier, PushPayload(userInfo: $0.request.content.userInfo))
    }
    let stale = PushPayload.staleIdentifiers(
      delivered: delivered,
      activeCards: activeCards,
      unreadChats: unreadChats,
      waitingBots: waitingBots,
      visibleChatId: visibleChatId,
      visibleBotId: visibleBotId
    )
    if !stale.isEmpty { center.removeDeliveredNotifications(withIdentifiers: stale) }
  }

  public func handleBackgroundSync(_ payload: PushPayload, badge: Int?) async {
    if let badge { try? await center.setBadgeCount(max(0, badge)) }
    let delivered = await center.deliveredNotifications()
    let now = Date()
    let tags = Set(payload.clearedTags)
    let cardIds = Set(payload.clearedCardIds)
    let chatIds = Set(payload.clearedChatIds)
    let stale = delivered.compactMap { notification -> String? in
      let item = PushPayload(userInfo: notification.request.content.userInfo)
      if item.isExpired(now: now) { return notification.request.identifier }
      if payload.kind == .clear, item.matchesClear(tags: tags, cardIds: cardIds, chatIds: chatIds) {
        return notification.request.identifier
      }
      if badge == 0, item.isNeedsYou || item.kind == .result {
        return notification.request.identifier
      }
      return nil
    }
    if !stale.isEmpty { center.removeDeliveredNotifications(withIdentifiers: stale) }
  }

  public func pruneExpired() async {
    let now = Date()
    let stale = await center.deliveredNotifications().compactMap { notification -> String? in
      let item = PushPayload(userInfo: notification.request.content.userInfo)
      return item.isExpired(now: now) ? notification.request.identifier : nil
    }
    if !stale.isEmpty { center.removeDeliveredNotifications(withIdentifiers: stale) }
  }

  private func pruneForVisible() async {
    guard permission == .granted else { return }
    let now = Date()
    let stale = await center.deliveredNotifications().compactMap { notification -> String? in
      let item = PushPayload(userInfo: notification.request.content.userInfo)
      if item.isExpired(now: now) { return notification.request.identifier }
      if item.kind == .result {
        if let chatId = item.resolvedChatId, let visibleChatId, chatId == visibleChatId {
          return notification.request.identifier
        }
        if item.resolvedChatId == nil, let botId = item.botId, let visibleBotId, botId == visibleBotId {
          return notification.request.identifier
        }
      }
      return nil
    }
    if !stale.isEmpty { center.removeDeliveredNotifications(withIdentifiers: stale) }
  }

  private func clearForSignOut(_ profile: ConnectionProfile) {
    center.removeAllDeliveredNotifications()
    FaceStillStore.shared()?.remove(partition: profile.partition)
    INInteraction.deleteAll(completion: nil)
    Task { try? await center.setBadgeCount(0) }
    pendingLink = nil
    pendingNotification = nil
    visibleBotId = nil
    visibleChatId = nil
  }

  func presentation(for payload: PushPayload) -> UNNotificationPresentationOptions {
    if payload.kind == .badge || payload.kind == .clear { return [.badge] }
    if let botId = payload.botId, botId == visibleBotId { return [.badge] }
    return [.banner, .list, .badge]
  }

  func handle(action: String, userText: String? = nil, payload: PushPayload, requestId: String, threadId: String) async {
    switch action {
    case Action.runOnce:
      await answer(.allow, payload: payload, requestId: requestId, threadId: threadId)
    case Action.dontRun:
      await answer(.deny, payload: payload, requestId: requestId, threadId: threadId)
    case Action.approvePolicy:
      await runBackgroundAction(payload: payload, requestId: requestId, threadId: threadId) { answerer, profile, cookie in
        guard let cardId = payload.cardId, let chatId = payload.resolvedChatId else { return .failed }
        return await answerer.answerPolicy(cardId: cardId, chatId: chatId, decision: .allow, profile: profile, cookie: cookie)
      }
    case Action.denyPolicy:
      await runBackgroundAction(payload: payload, requestId: requestId, threadId: threadId) { answerer, profile, cookie in
        guard let cardId = payload.cardId, let chatId = payload.resolvedChatId else { return .failed }
        return await answerer.answerPolicy(cardId: cardId, chatId: chatId, decision: .deny, profile: profile, cookie: cookie)
      }
    case Action.applySetting:
      await runBackgroundAction(payload: payload, requestId: requestId, threadId: threadId) { answerer, profile, cookie in
        guard let cardId = payload.cardId, let chatId = payload.resolvedChatId else { return .failed }
        return await answerer.answerSetting(cardId: cardId, chatId: chatId, apply: true, profile: profile, cookie: cookie)
      }
    case Action.dismissSetting:
      await runBackgroundAction(payload: payload, requestId: requestId, threadId: threadId) { answerer, profile, cookie in
        guard let cardId = payload.cardId, let chatId = payload.resolvedChatId else { return .failed }
        return await answerer.answerSetting(cardId: cardId, chatId: chatId, apply: false, profile: profile, cookie: cookie)
      }
    case Action.reply:
      guard let text = userText, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
      await runBackgroundAction(payload: payload, requestId: requestId, threadId: threadId) { answerer, profile, cookie in
        await answerer.reply(text: text, payload: payload, profile: profile, cookie: cookie)
      }
    case Action.markRead:
      await runBackgroundAction(payload: payload, requestId: requestId, threadId: threadId) { answerer, profile, cookie in
        guard let chatId = payload.resolvedChatId else { return .settled }
        return await answerer.markRead(chatId: chatId, profile: profile, cookie: cookie)
      }
    case UNNotificationDismissActionIdentifier: break
    default:
      let link = payload.link
      onPrefetchPayload?(payload)
      onPrefetch?(link)
      pendingNotification = payload
      pendingLink = link
    }
  }

  private func runBackgroundAction(
    payload: PushPayload,
    requestId: String,
    threadId: String,
    work: @escaping @Sendable (ApprovalAnswerer, ConnectionProfile, String) async -> ApprovalAnswerer.Outcome
  ) async {
    #if os(iOS)
    let background = UIApplication.shared.beginBackgroundTask(withName: "Botroom notification action")
    defer { if background != .invalid { UIApplication.shared.endBackgroundTask(background) } }
    #endif
    guard let signIn = account.storedSignIn() else {
      await postNotice(body: Copy.signInToAnswer, payload: payload, replacing: requestId, threadId: threadId)
      return
    }
    let answerer = self.answerer
    let profile = signIn.profile
    let cookie = signIn.cookie
    let outcome = await withTaskGroup(of: ApprovalAnswerer.Outcome?.self) { group in
      group.addTask { await work(answerer, profile, cookie) }
      group.addTask { try? await Task.sleep(for: .seconds(25)); return nil }
      let first = await group.next() ?? nil
      group.cancelAll()
      return first
    } ?? .failed
    switch outcome {
    case .settled:
      center.removeDeliveredNotifications(withIdentifiers: [requestId])
    case .signedOut:
      await postNotice(body: Copy.signInToAnswer, payload: payload, replacing: requestId, threadId: threadId)
    case .failed, .changed, .expired, .unknown:
      await postNotice(body: Copy.couldntAnswer(payload.botName ?? "Botroom"), payload: payload, replacing: requestId, threadId: threadId)
    }
  }

  private func answer(_ decision: ApprovalAnswer, payload: PushPayload, requestId: String, threadId: String) async {
    #if os(iOS)
    let background = UIApplication.shared.beginBackgroundTask(withName: "Botroom answer")
    defer { if background != .invalid { UIApplication.shared.endBackgroundTask(background) } }
    #endif
    guard let approvalId = payload.approvalId, let card = payload.cardId else {
      await postNotice(body: Copy.couldntAnswer(payload.botName ?? "Botroom"), payload: payload, replacing: requestId, threadId: threadId)
      return
    }
    guard let signIn = account.storedSignIn() else {
      await postNotice(body: Copy.signInToAnswer, payload: payload, replacing: requestId, threadId: threadId)
      return
    }
    let answerer = self.answerer
    let outcome = await withTaskGroup(of: ApprovalAnswerer.Outcome?.self) { group in
      group.addTask { await answerer.answer(approvalId: approvalId, card: card, decision: decision, profile: signIn.profile, cookie: signIn.cookie) }
      group.addTask { try? await Task.sleep(for: .seconds(25)); return nil }
      let first = await group.next() ?? nil
      group.cancelAll()
      return first
    } ?? .failed
    switch outcome {
    case .settled:
      center.removeDeliveredNotifications(withIdentifiers: [requestId])
    case .signedOut:
      await postNotice(body: Copy.signInToAnswer, payload: payload, replacing: requestId, threadId: threadId)
    case .failed, .changed, .expired, .unknown:
      await postNotice(body: Copy.couldntAnswer(payload.botName ?? "Botroom"), payload: payload, replacing: requestId, threadId: threadId)
    }
  }

  private func postNotice(body: String, payload: PushPayload, replacing requestId: String, threadId: String) async {
    let content = UNMutableNotificationContent()
    content.title = payload.botName ?? "Botroom"
    content.body = body
    content.categoryIdentifier = Self.openCategory
    content.threadIdentifier = threadId
    var info: [String: Any] = ["v": 1, "kind": payload.kind.rawValue]
    if let botId = payload.botId { info["botId"] = botId }
    if let botName = payload.botName { info["botName"] = botName }
    if let url = payload.url { info["url"] = url }
    content.userInfo = info
    center.removeDeliveredNotifications(withIdentifiers: [requestId])
    try? await center.add(UNNotificationRequest(identifier: "notice-\(requestId)", content: content, trigger: nil))
  }

  public static var systemSettingsURL: URL? {
    #if os(iOS)
    URL(string: UIApplication.openNotificationSettingsURLString)
    #else
    URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension")
    #endif
  }
}

extension NotificationCoordinator: UNUserNotificationCenterDelegate {
  nonisolated public func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                                 withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
    let payload = PushPayload(userInfo: notification.request.content.userInfo)
    nonisolated(unsafe) let present = completionHandler
    Task { @MainActor in present(self.presentation(for: payload)) }
  }

  nonisolated public func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                                 withCompletionHandler completionHandler: @escaping () -> Void) {
    let request = response.notification.request
    let payload = PushPayload(userInfo: request.content.userInfo)
    let action = response.actionIdentifier, requestId = request.identifier, threadId = request.content.threadIdentifier
    let userText = (response as? UNTextInputNotificationResponse)?.userText
    nonisolated(unsafe) let finish = completionHandler
    Task { @MainActor in
      await self.handle(action: action, userText: userText, payload: payload, requestId: requestId, threadId: threadId)
      finish()
    }
  }
}

#if os(macOS)
extension BotroomAppDelegate {
  public func application(_ application: NSApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    NotificationCoordinator.installed?.didRegister(token: deviceToken)
  }

  public func application(_ application: NSApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {}

  public func application(_ application: NSApplication, didReceiveRemoteNotification userInfo: [String: Any]) {
    let payload = PushPayload(userInfo: userInfo)
    guard payload.kind == .clear || payload.kind == .badge else { return }
    let badge = (userInfo["aps"] as? [String: Any])?["badge"] as? Int
    Task { @MainActor in
      await NotificationCoordinator.installed?.handleBackgroundSync(payload, badge: badge)
    }
  }
}
#endif

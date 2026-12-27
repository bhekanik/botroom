#if os(iOS)
import BackgroundTasks
import BotroomCore
import BotroomFeatures
import os
import UIKit

final class AppDelegate: NSObject, UIApplicationDelegate {
  static let refreshTaskIdentifier = "xyz.planetaryescape.Botroom.refresh"
  @MainActor static var onBackgroundRefresh: (@MainActor (_ chatId: String?) async -> Void)?
  @MainActor static var onMemoryWarning: (@MainActor () -> Void)?

  private static let waitingActionType = "xyz.planetaryescape.Botroom.quick.waiting"
  private static let talkActionType = "xyz.planetaryescape.Botroom.quick.talk"
  private static let recordActionType = "xyz.planetaryescape.Botroom.quick.record"
  private static let botActionType = "xyz.planetaryescape.Botroom.quick.bot"

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.refreshTaskIdentifier, using: .main) { task in
      guard let refreshTask = task as? BGAppRefreshTask else {
        task.setTaskCompleted(success: false)
        return
      }
      Self.handleBackgroundRefresh(refreshTask)
    }
    Self.scheduleBackgroundRefresh()
    return true
  }

  func applicationDidReceiveMemoryWarning(_ application: UIApplication) {
    Task { @MainActor in
      BotroomLog.app.warning("Received iOS memory warning; evicting inactive caches")
      Self.onMemoryWarning?()
    }
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    NotificationCoordinator.installed?.didRegister(token: deviceToken)
  }

  func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    BotroomLog.notifications.error("APNs registration failed: \(String(describing: error), privacy: .public)")
  }

  func application(
    _ application: UIApplication,
    configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let config = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
    config.delegateClass = BotroomSceneDelegate.self
    return config
  }

  func application(
    _ application: UIApplication,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    completionHandler(Self.handleQuickAction(shortcutItem))
  }

  func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    let payload = PushPayload(userInfo: userInfo)
    if [.input, .escalation, .result].contains(payload.kind), let chatId = payload.resolvedChatId,
       application.applicationState != .active {
      nonisolated(unsafe) let finish = completionHandler
      Task { @MainActor in
        await Self.onBackgroundRefresh?(chatId)
        finish(.newData)
      }
      return
    }
    guard payload.kind == .clear || payload.kind == .badge else {
      completionHandler(.noData)
      return
    }
    let badge = (userInfo["aps"] as? [String: Any])?["badge"] as? Int
    nonisolated(unsafe) let finish = completionHandler
    Task { @MainActor in
      if let coordinator = NotificationCoordinator.installed {
        await coordinator.handleBackgroundSync(payload, badge: badge)
        finish(.newData)
      } else {
        finish(.noData)
      }
    }
  }

  static func scheduleBackgroundRefresh() {
    let request = BGAppRefreshTaskRequest(identifier: refreshTaskIdentifier)
    request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
    do {
      try BGTaskScheduler.shared.submit(request)
    } catch {
      BotroomLog.app.debug("Background refresh schedule skipped: \(String(describing: error), privacy: .public)")
    }
  }

  private static func handleBackgroundRefresh(_ task: BGAppRefreshTask) {
    scheduleBackgroundRefresh()
    let work = Task { @MainActor in
      await onBackgroundRefresh?(nil)
    }
    task.expirationHandler = {
      work.cancel()
    }
    Task {
      await work.value
      task.setTaskCompleted(success: !work.isCancelled)
    }
  }

  @MainActor
  static func updateQuickActions(waiting: [SharedWaitingItem], bots: [SharedBotSummary]) {
    var items: [UIApplicationShortcutItem] = []
    if let first = waiting.first {
      var info: [String: NSSecureCoding] = [
        "botId": first.botId as NSString,
        "chatId": first.chatId as NSString,
      ]
      if let cardId = first.cardId, !cardId.isEmpty {
        info["cardId"] = cardId as NSString
      }
      items.append(UIApplicationShortcutItem(
        type: waitingActionType,
        localizedTitle: "\(first.botName) needs you",
        localizedSubtitle: first.body,
        icon: UIApplicationShortcutIcon(systemImageName: "hand.raised.fill"),
        userInfo: info
      ))
    }
    items.append(UIApplicationShortcutItem(
      type: talkActionType,
      localizedTitle: "Talk to Botroom",
      localizedSubtitle: "Start voice mode",
      icon: UIApplicationShortcutIcon(systemImageName: "mic.fill"),
      userInfo: nil
    ))
    items.append(UIApplicationShortcutItem(
      type: recordActionType,
      localizedTitle: "Record Meeting",
      localizedSubtitle: "Capture notes and actions",
      icon: UIApplicationShortcutIcon(systemImageName: "waveform"),
      userInfo: nil
    ))
    if let pinned = bots.first(where: { $0.pinned }) ?? bots.first {
      var info: [String: NSSecureCoding] = ["botId": pinned.id as NSString]
      if let chatId = pinned.chatId, !chatId.isEmpty {
        info["chatId"] = chatId as NSString
      }
      items.append(UIApplicationShortcutItem(
        type: botActionType,
        localizedTitle: "Chat with \(pinned.name)",
        localizedSubtitle: pinned.statusLabel,
        icon: UIApplicationShortcutIcon(systemImageName: "bubble.left.fill"),
        userInfo: info
      ))
    }
    UIApplication.shared.shortcutItems = Array(items.prefix(4))
  }

  @MainActor
  @discardableResult
  static func handleQuickAction(_ shortcutItem: UIApplicationShortcutItem) -> Bool {
    switch shortcutItem.type {
    case talkActionType:
      if let handler = BotroomIntentBridge.onOpenVoice {
        handler()
      } else {
        BotroomIntentBridge.pendingVoice = true
      }
      return true
    case recordActionType:
      if let handler = BotroomIntentBridge.onRecordMeeting {
        handler()
      } else {
        BotroomIntentBridge.pendingRecordMeeting = true
      }
      return true
    case waitingActionType, botActionType:
      guard let botId = shortcutItem.userInfo?["botId"] as? String, !botId.isEmpty else { return false }
      let chatId = shortcutItem.userInfo?["chatId"] as? String
      let cardId = shortcutItem.userInfo?["cardId"] as? String
      if let chatId, !chatId.isEmpty {
        NotificationCoordinator.installed?.pendingLink = .conversation(
          botId: botId,
          chatId: chatId,
          card: cardId?.isEmpty == false ? cardId : nil
        )
      } else {
        NotificationCoordinator.installed?.pendingLink = .bot(botId: botId)
      }
      return true
    default:
      return false
    }
  }
}

final class BotroomSceneDelegate: NSObject, UIWindowSceneDelegate {
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    if let shortcutItem = connectionOptions.shortcutItem {
      Task { @MainActor in
        AppDelegate.handleQuickAction(shortcutItem)
      }
    }
  }

  func windowScene(
    _ windowScene: UIWindowScene,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    completionHandler(AppDelegate.handleQuickAction(shortcutItem))
  }
}
#endif

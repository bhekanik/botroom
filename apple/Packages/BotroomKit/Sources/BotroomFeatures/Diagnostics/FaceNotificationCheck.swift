#if DEBUG
import BotroomCore
import BotroomFaceStills
import Foundation
import UserNotifications

enum FaceNotificationCheck {
  static func postIfAsked(bots: [RosterBot]) {
    let arguments = ProcessInfo.processInfo.arguments
    guard let flag = arguments.firstIndex(of: "--native-face-notification-check"), arguments.indices.contains(flag + 1),
          let bot = bots.first(where: { $0.name == arguments[flag + 1] }) else { return }
    let content = UNMutableNotificationContent()
    content.title = bot.name
    content.body = "Needs you"
    content.threadIdentifier = "bot:face-check"
    content.userInfo = ["botId": bot.id]
    FaceNotification.faced(content, store: FaceStillStore.shared(), appearance: .light) { faced in
      let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 6, repeats: false)
      UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "face-check", content: faced, trigger: trigger))
    }
  }
}
#endif

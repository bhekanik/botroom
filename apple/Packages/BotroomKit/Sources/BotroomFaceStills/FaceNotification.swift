import Foundation
import Intents
import UserNotifications

public enum FaceNotification {
  public static func faced(_ content: UNNotificationContent, store: FaceStillStore?, appearance: FaceStillStore.Appearance,
                           completion: @escaping @Sendable (UNNotificationContent) -> Void) {
    guard let botId = content.userInfo["botId"] as? String, let still = store?.still(botId: botId, appearance: appearance) else {
      completion(content)
      return
    }
    let intent = intent(botId: botId, name: content.title, thread: content.threadIdentifier, still: still)
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    nonisolated(unsafe) let original = content
    nonisolated(unsafe) let message = intent
    interaction.donate { _ in
      completion((try? original.updating(from: message)) ?? original)
    }
  }

  private static func intent(botId: String, name: String, thread: String, still: Data) -> INSendMessageIntent {
    let image = INImage(imageData: still)
    let sender = INPerson(personHandle: INPersonHandle(value: botId, type: .unknown), nameComponents: nil, displayName: name,
                          image: image, contactIdentifier: nil, customIdentifier: botId)
    let intent = INSendMessageIntent(recipients: nil, outgoingMessageType: .outgoingMessageText, content: nil, speakableGroupName: nil,
                                     conversationIdentifier: thread, serviceName: nil, sender: sender, attachments: nil)
    #if os(iOS)
    intent.setImage(image, forParameterNamed: \.sender)
    #endif
    return intent
  }
}

import BotroomContract
import Foundation

public struct MessageReference: Hashable, Sendable, Codable {
  public let entryId: String
  public let messageIndex: Int

  public init(entryId: String, messageIndex: Int) {
    self.entryId = entryId
    self.messageIndex = messageIndex
  }

  var contract: Components.Schemas.MessageTarget {
    Components.Schemas.MessageTarget(entryId: entryId, messageIndex: messageIndex)
  }
}

public struct QuotedMessage: Hashable, Sendable, Codable {
  public let target: MessageReference
  public let role: String
  public let text: String
  public let authorName: String?

  public init(target: MessageReference, role: String, text: String, authorName: String? = nil) {
    self.target = target
    self.role = role
    self.text = text
    self.authorName = authorName
  }
}

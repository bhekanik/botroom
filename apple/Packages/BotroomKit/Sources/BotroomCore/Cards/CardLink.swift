import Foundation

public enum CardLink {
  public static func web(_ address: BotroomAddress, botId: String, chatId: String, card: String) -> URL {
    var components = URLComponents(url: address.url("/b/\(CommandClient.part(botId))/c/\(CommandClient.part(chatId))"), resolvingAgainstBaseURL: false)!
    components.queryItems = [URLQueryItem(name: "card", value: card)]
    return components.url!
  }
}

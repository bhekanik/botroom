import Foundation

public enum ServerReply: Equatable, Sendable {
  case ok(Data)
  case botroomError(status: Int, code: String, message: String)
  case authError(status: Int, code: String?, message: String)
  case notBotroom(status: Int)

  struct V1Envelope: Decodable { struct Body: Decodable { let code: String; let message: String }; let error: Body }
  static let serverFault = "Something went wrong on the Botroom server."
  private static func plainWords(_ error: V1Envelope.Body) -> String {
    error.code == "internal" ? "\(serverFault) Try again." : error.message
  }
  struct AuthEnvelope: Decodable { let message: String?; let code: String? }

  public static func v1(status: Int, body: Data) -> ServerReply {
    struct Success: Decodable { struct Meta: Decodable { let requestId: String? }; let meta: Meta }
    if (200..<300).contains(status) {
      return (try? JSONDecoder().decode(Success.self, from: body)) != nil ? .ok(body) : .notBotroom(status: status)
    }
    if let envelope = try? JSONDecoder().decode(V1Envelope.self, from: body) {
      return .botroomError(status: status, code: envelope.error.code, message: plainWords(envelope.error))
    }
    return .notBotroom(status: status)
  }

  public static func auth(status: Int, body: Data) -> ServerReply {
    if (200..<300).contains(status) { return .ok(body) }
    if let envelope = try? JSONDecoder().decode(AuthEnvelope.self, from: body), let message = envelope.message {
      return .authError(status: status, code: envelope.code, message: message)
    }
    if let envelope = try? JSONDecoder().decode(V1Envelope.self, from: body) {
      return .botroomError(status: status, code: envelope.error.code, message: plainWords(envelope.error))
    }
    return .notBotroom(status: status)
  }
}

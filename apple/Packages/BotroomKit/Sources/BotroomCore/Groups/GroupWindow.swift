import BotroomContract
import Foundation

public struct GroupWindow: Decodable, Equatable, Sendable {
  public struct Message: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let kind: String
    public let at: Double
    public let author: String
    public let text: String
    public let toBot: Bool
  }
  public struct Note: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let title: String
  }
  public struct Memory: Decodable, Equatable, Sendable {
    public let allowed: [Note]
    public let withheld: [String]
  }
  public let runId: String
  public let botId: String
  public let botName: String
  public let askedBy: String?
  public let total: Int
  public let shown: [Message]
  public let leftOut: [Message]
  public let leftOutCount: Int
  public let memory: Memory
}

public enum GroupWindowRead: Equatable, Sendable { case window(GroupWindow), nothingSaved, failed }

extension GroupClient {
  func window(_ address: BotroomAddress, cookie: String, groupId: String, runId: String) async throws(GroupReadFailure) -> GroupWindow {
    let data = try await read(address, cookie: cookie, path: "/api/v1/groups/\(CommandClient.part(groupId))/windows/\(CommandClient.part(runId))")
    struct Envelope: Decodable { let data: GroupWindow }
    guard (try? JSONDecoder().decode(Components.Schemas.GroupWindowViewEnvelope.self, from: data)) != nil,
          let window = try? JSONDecoder().decode(Envelope.self, from: data).data, window.runId == runId else {
      throw .unavailable("Could not read what this bot was given. Try again.")
    }
    return window
  }
}

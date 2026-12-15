import BotroomContract
import Foundation

public struct PeopleClient: Sendable {
  let notifications: NotificationsClient

  public init(http: HTTPClient = URLSessionHTTPClient()) {
    self.notifications = NotificationsClient(http: http)
  }

  public func list(query: String? = nil, at address: BotroomAddress, cookie: String) async -> Result<[Components.Schemas.PersonCard], NotificationsFailure> {
    let trimmed = query?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let suffix = trimmed.isEmpty ? "" : "?q=\(CommandClient.part(trimmed))"
    return await notifications.send(
      "GET",
      "/api/v1/people\(suffix)",
      body: Optional<Components.Schemas.PersonDelete>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.PeopleListEnvelope.self
    ).map(\.data.people)
  }

  public func upsert(
    id: String? = nil,
    displayName: String,
    aliases: [String]? = nil,
    relationship: String? = nil,
    notes: String? = nil,
    at address: BotroomAddress,
    cookie: String
  ) async -> ChangeOutcome {
    await save(
      "/api/v1/people",
      body: Components.Schemas.PersonUpsert(
        aliases: aliases,
        displayName: displayName,
        id: id,
        notes: notes,
        relationship: relationship
      ),
      address: address,
      cookie: cookie
    )
  }

  public func merge(sourceId: String, targetId: String, at address: BotroomAddress, cookie: String) async -> ChangeOutcome {
    await save(
      "/api/v1/people/\(NotificationsClient.segment(sourceId))/merge",
      body: Components.Schemas.PersonMerge(targetId: targetId),
      address: address,
      cookie: cookie
    )
  }

  private func save<Body: Encodable>(_ path: String, body: Body, address: BotroomAddress, cookie: String) async -> ChangeOutcome {
    let reply = await notifications.exchange("POST", path, body: body, address: address, cookie: cookie)
    switch reply {
    case .success(.ok(let data)):
      if (try? JSONDecoder().decode(Components.Schemas.PersonSavedEnvelope.self, from: data)) != nil { return .done }
    case .success(.botroomError(400, "invalid_input", let message)) where !message.isEmpty:
      return .refused(message)
    case .success(.botroomError(404, "not_found", _)):
      return .refused("This person is no longer available. Cancel and reopen People.")
    case .failure(.offline):
      return .refused("You’re offline. Reconnect and try again.")
    default: break
    }
    return .refused("Couldn’t confirm the change. Check People before trying again.")
  }

  public func delete(personId: String, at address: BotroomAddress, cookie: String) async -> Result<Bool, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/people/\(NotificationsClient.segment(personId))/delete",
      body: Components.Schemas.PersonDelete(),
      address: address,
      cookie: cookie,
      as: Components.Schemas.PersonDeletedEnvelope.self
    ).map(\.data.deleted)
  }
}

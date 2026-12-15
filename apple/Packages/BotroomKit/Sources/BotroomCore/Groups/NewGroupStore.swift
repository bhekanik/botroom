import BotroomContract
import Foundation
import Observation

@MainActor @Observable
public final class NewGroupStore {
  public private(set) var people: [String] = []
  public private(set) var bots: [String] = []
  public var name: String { get { typedName } set { if !isLocked { typedName = newValue } } }
  public var keep: Bool { get { keeps } set { if !isLocked { keeps = newValue } } }
  public var text: String { get { words } set { if !isLocked { words = newValue } } }
  public private(set) var created: String?
  public private(set) var isUnconfirmed = false
  public var problem: String? { readback.error }
  public var busy: Bool { readback.busy }
  public var sending: Bool { readback.saving }
  public var fresh: Bool { readback.fresh }
  public var choices: GroupChoices { directory.choices }

  private var typedName = ""
  private var keeps = false
  private var words = ""
  private var attempt: (draft: Draft, operationId: String, before: Set<String>)?
  private var isLocked: Bool { sending || isUnconfirmed || created != nil }
  private let directory: GroupRoomStore
  private let address: BotroomAddress
  private let cookie: String
  private let client: GroupClient
  private let isCurrent: @MainActor () -> Bool
  private let readback: PreferenceReadback<GroupDirectory>

  private struct Draft: Equatable {
    let name: String
    let people: [String]
    let bots: [String]
    let keep: Bool
    let content: String
    let addressed: [String]

    func matches(_ group: GroupSummary) -> Bool {
      group.name == name && group.persistent == keep && Set(group.bots) == Set(bots)
        && Set(group.people.filter { !$0.you }.map(\.key)) == Set(people)
    }

    func body(operationId: String) -> Data? {
      try? JSONEncoder().encode(Components.Schemas.GroupCreate(
        botIds: bots, message: .init(addressed: addressed, content: content), name: name, operationId: operationId, people: people, persistent: keep))
    }
  }

  init(directory: GroupRoomStore, address: BotroomAddress, cookie: String, client: GroupClient,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.directory = directory
    self.address = address
    self.cookie = cookie
    self.client = client
    self.isCurrent = isCurrent
    readback = PreferenceReadback(unconfirmed: "Could not confirm whether the group was made. Check again before you start it.",
                                  isCurrent: isCurrent, onSignedOut: onSignedOut) { [weak directory] in
      await directory?.readBack() ?? .failed("Could not read your groups. Try again.")
    }
  }

  func suspend() { readback.suspend() }

  func activate() {
    readback.activate()
    Task { await refresh() }
  }

  public func refresh() async {
    await readback.refresh()
    guard isUnconfirmed, readback.fresh, let attempt else { return }
    isUnconfirmed = false
    await settle(attempt)
  }

  public func togglePerson(_ key: String) { if !isLocked { people = toggled(key, in: people) } }
  public func toggleBot(_ id: String) { if !isLocked { bots = toggled(id, in: bots) } }

  public var addressed: [String] {
    var ids = bots.count == 1 ? bots : []
    let named = bots.map { id in (id: id, name: choices.bots.first { $0.id == id }?.name ?? "") }
    for id in GroupChoices.mentioned(words, among: named) where !ids.contains(id) { ids.append(id) }
    return ids
  }

  public var exposed: [GroupChoices.Bot] { people.isEmpty ? [] : choices.exposed(bots: bots, to: people) }
  public var ready: Bool { !people.isEmpty && !bots.isEmpty }
  public var canCreate: Bool {
    ready && readback.canChange && !isLocked && !content.isEmpty && words.utf16.count <= 4000
      && typedName.utf16.count <= GroupChangeStore.nameLimit
      && people.allSatisfy { key in choices.people.contains { $0.key == key } } && bots.allSatisfy { id in choices.bots.contains { $0.id == id } }
  }
  private var content: String { words.trimmingCharacters(in: .whitespacesAndNewlines) }

  public func create() async {
    guard canCreate else { return }
    let draft = Draft(name: typedName.trimmingCharacters(in: .whitespacesAndNewlines), people: people, bots: bots, keep: keeps,
                      content: content, addressed: addressed)
    let operationId = attempt?.draft == draft ? attempt?.operationId ?? CommandClient.newOperationId() : CommandClient.newOperationId()
    let before = attempt?.draft == draft ? attempt?.before ?? [] : Set(directory.summaries.map(\.id))
    guard let body = draft.body(operationId: operationId) else { return }
    attempt = (draft, operationId, before)
    let outcome = await readback.save {
      await PreferenceRequest(path: "/api/v1/groups", body: body).reply(client.http, address: address, cookie: cookie,
                                                                       unreadable: "Could not read Botroom's response. Check again.") { data in
        (try? JSONDecoder().decode(Components.Schemas.GroupCreatedEnvelope.self, from: data))?.data.id
      }
    } adopt: { _ in nil } landed: { $0.groups.contains { !before.contains($0.id) && draft.matches($0) } }
    switch outcome {
    case .saved(let id): created = id
    case .readBack: if let attempt { await settle(attempt) }
    case .unconfirmed: isUnconfirmed = true
    case .refused, .dropped: break
    }
  }

  private func settle(_ attempt: (draft: Draft, operationId: String, before: Set<String>)) async {
    guard let group = directory.summaries.first(where: { !attempt.before.contains($0.id) && attempt.draft.matches($0) }) else { return }
    if let page = try? await client.page(address, cookie: cookie, groupId: group.id), isCurrent(),
       !page.items.contains(where: { $0.you && $0.body == attempt.draft.content }),
       let conversation = directory.conversation(for: group.id), conversation.draft.isEmpty {
      conversation.draft = attempt.draft.content
      conversation.selectRecipients(attempt.draft.addressed)
    }
    guard isCurrent() else { return }
    created = group.id
  }

  private func toggled(_ id: String, in list: [String]) -> [String] {
    list.contains(id) ? list.filter { $0 != id } : list + [id]
  }
}

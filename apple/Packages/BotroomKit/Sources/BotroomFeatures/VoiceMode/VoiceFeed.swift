import BotroomCore

struct VoiceFeed: Hashable {
  let count: Int
  let last: String?
  let length: Int
  let live: String?
  let busy: Bool
  let typing: Bool
}

extension VoiceFeed {
  init(group store: GroupConversationStore) {
    let items = store.conversation?.items ?? []
    self.init(count: items.count, last: items.last?.id, length: items.last?.body.utf16.count ?? 0, live: nil,
              busy: !(store.conversation?.status.isEmpty ?? true) || !(store.conversation?.queued.isEmpty ?? true),
              typing: !store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
  }
}

import BotroomCore

extension DictationDraft {
  static func key(_ groupId: String) -> String { "group:\(groupId)" }

  init(_ group: GroupConversationStore, _ room: RoomStore) {
    self.init(botId: Self.key(group.groupId), chatId: { nil }, context: { [weak room] in room?.accountContext },
              insert: { [weak group] words in
                guard let group, group.pending == nil, !group.isSending else { return }
                group.draft = Self.appended(words, to: group.draft)
                group.flushDraft()
              })
  }

  static func key(for composer: ComposerStore) -> String {
    composer.thread.map { "thread:\($0)" } ?? composer.botId
  }

  init(_ composer: ComposerStore, _ room: RoomStore) {
    let botId = composer.botId
    let thread = composer.thread
    self.init(botId: Self.key(for: composer), chatId: { [weak room] in thread ?? room?.chatIds[botId] }, context: { [weak room] in room?.accountContext },
              insert: { [weak composer] words in
                guard let composer else { return }
                composer.draft = Self.appended(words, to: composer.draft)
                composer.flushDraft()
              })
  }
}

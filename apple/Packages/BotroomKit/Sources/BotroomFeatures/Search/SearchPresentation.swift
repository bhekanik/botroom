import BotroomCore
import BotroomDesign
import SwiftUI

struct SearchOpener {
  let room: RoomStore
  @Binding var selection: RoomSelection?
  @Binding var path: [RoomSelection]
  let openURL: OpenURLAction
  let panels: PanelRequests

  func open(_ result: SearchResult) {
    guard let target = target(of: result) else { return }
    room.search.recordOpened(result)
    switch target {
    case .conversation(let botId, let anchor): open(bot: botId, at: anchor)
    case .panel(let botId, let panel):
      if let tab = ProfileTab.parse(panel) { open(bot: botId, tab: tab) }
    case .web(let url): openURL(url)
    }
  }

  func target(of result: SearchResult) -> SearchTarget? {
    result.target(address: room.profile.address, bots: Set(room.bots.map(\.id)), chatIds: room.chatIds)
  }

  func opensHere(_ result: SearchResult) -> Bool {
    result.opensHere(bots: Set(room.bots.map(\.id)), chatIds: room.chatIds)
  }

  func open(bot botId: String, at anchor: ConversationAnchor? = nil) {
    if let anchor { room.arrive(botId: botId, at: anchor) }
    go(.bot(botId), landing: anchor == nil)
  }

  func open(bot botId: String, tab: ProfileTab) {
    panels.pending = .init(botId: botId, tab: tab)
    go(.bot(botId))
  }

  func opensHere(_ link: AppLink) -> Bool {
    link.opensHere(bots: Set(room.bots.map(\.id)), chatIds: room.chatIds, groups: Set(room.groups.summaries.map(\.id)))
  }

  func open(_ link: AppLink) {
    switch link {
    case .group(let id, let entry):
      go(.group(id), landing: entry == nil)
      if let entry { room.groups.conversation(for: id)?.land(on: entry) }
    case .conversation(let botId, _, let anchor, let panel):
      open(bot: botId, at: anchor)
      if let tab = panel.flatMap(ProfileTab.parse) { panels.pending = .init(botId: botId, tab: tab) }
    }
  }

  func ask(_ bot: RosterBot, _ message: String) -> Bool {
    let working = StatusLine.performing.contains(bot.activity?.state ?? "")
    guard room.connection == .live, room.hasFreshSnapshot, room.composer(forBot: bot.id).ask(message, working: working) != nil else { return false }
    go(.bot(bot.id), landing: false)
    return true
  }

  func go(_ place: RoomSelection, landing: Bool = true) {
    #if os(iOS)
    guard path.last != place else { return }
    if landing { room.landOnWaiting(place) }
    path = [place]
    #else
    if landing, selection != place { room.landOnWaiting(place) }
    selection = place
    #endif
  }
}

extension SearchStore {
  func botMatches(_ bots: [RosterBot]) -> [RosterBot] {
    guard filters.isEmpty else { return [] }
    return matching(bots, query: query)
  }

  func groupMatches(_ groups: [GroupSummary], bots: [RosterBot]) -> [GroupSummary] {
    guard filters.isEmpty else { return [] }
    return groups.filter { group in
      !group.archived && SearchTerms.matchesAll(group.title { id in bots.first { $0.id == id }?.name ?? "A bot" }, query: query)
    }
  }
}

extension EnvironmentValues {
  @Entry var conversationCovered = false
}

import Foundation

struct GroupTranscriptWindow: Equatable, Sendable {
  enum Merge { case merged(GroupTranscriptWindow), rewritten }
  let groupId: String
  private(set) var entryIds: [String]
  private(set) var items: [GroupConversationItem]
  private(set) var start: Int
  private(set) var total: Int
  private(set) var unknownKinds: [String]

  init?(_ page: GroupConversation) {
    guard let window = page.window else { return nil }
    groupId = page.group.id
    entryIds = page.entryIds
    items = page.items
    start = window.start
    total = window.total
    unknownKinds = page.unknownKinds
  }

  var metadata: GroupConversation.Window {
    .init(start: start, total: total, firstId: entryIds.first, lastId: entryIds.last,
          hasEarlier: start > 0, hasLater: start + entryIds.count < total)
  }

  func merge(_ page: GroupConversation, cursor: GroupTranscriptCursor) -> Merge {
    guard let next = GroupTranscriptWindow(page), next.groupId == groupId else { return .rewritten }
    if case .entry = cursor { return .merged(next) }
    let end = start + entryIds.count
    let nextEnd = next.start + next.entryIds.count
    switch cursor {
    case .before:
      guard nextEnd == start else { return .rewritten }
    case .after:
      guard next.start == end else { return .rewritten }
    case .tail:
      if next.start > end || nextEnd < start { return .rewritten }
    case .entry: break
    }
    guard next.total >= max(total, max(end, nextEnd)) else { return .rewritten }
    let overlapStart = max(start, next.start)
    let overlapEnd = min(end, nextEnd)
    if overlapStart < overlapEnd {
      for position in overlapStart..<overlapEnd {
        guard entryIds[position - start] == next.entryIds[position - next.start] else { return .rewritten }
      }
    }
    var ids = next.start < start ? Array(next.entryIds.prefix(start - next.start)) : []
    ids.append(contentsOf: entryIds)
    if nextEnd > end { ids.append(contentsOf: next.entryIds.suffix(nextEnd - end)) }
    guard Set(ids).count == ids.count else { return .rewritten }
    var byId = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) })
    for item in next.items { byId[item.id] = item }
    var merged = self
    merged.entryIds = ids
    merged.items = ids.compactMap { byId[$0] }
    merged.start = min(start, next.start)
    merged.total = next.total
    merged.unknownKinds = Array(Set(unknownKinds + next.unknownKinds)).sorted()
    return .merged(merged)
  }

  func conversation(using page: GroupConversation) -> GroupConversation {
    .init(group: page.group, entryIds: entryIds, items: items, window: metadata,
          status: page.status, queued: page.queued, retry: page.retry, readThrough: page.readThrough, unknownKinds: unknownKinds)
  }
}

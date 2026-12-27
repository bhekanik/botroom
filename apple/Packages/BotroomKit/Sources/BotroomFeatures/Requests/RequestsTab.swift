import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct WaitingSectionsView: View {
  let bot: RosterBot
  let name: String
  let room: RoomStore
  let store: BotRequestsStore
  let open: (String) -> Void
  let openGroup: (_ id: String, _ card: String) -> Void
  @State private var thread: WaitingThread?

  private var sections: RequestSections { RequestSections(room.attention.snapshot, botId: bot.id, botName: name, list: store.list) }

  var body: some View {
    ForEach(sections.sections, id: \.section) { group in
      Section {
        ForEach(group.rows) { row in waiting(row) }
      } header: {
        ProfileHeading(title: group.section.rawValue, trailing: String(RequestSections.count(group.section, group.rows)))
      }
    }
  }

  private func openRow(_ row: WaitingItem) {
    if let group = row.groupId {
      openGroup(group, row.anchor)
    } else if let chatId = row.chatId, chatId != room.chatIds[bot.id] {
      thread = WaitingThread(botId: bot.id, chatId: chatId, failure: row.section == .failures ? row.detail : nil, row: row.id)
    } else {
      open(row.anchor)
    }
  }

  private func waiting(_ row: WaitingItem) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { openRow(row) } label: {
        HStack(spacing: 12) {
          RosterFace(bot: bot, size: FaceSize.row).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline) {
              Text(row.title).font(Typography.name).foregroundStyle(Palette.foreground)
              Spacer(minLength: 8)
              if let age = row.age() { Text(age).font(Typography.caption).foregroundStyle(Palette.muted) }
            }
            Text(detail(row)).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          }
          .multilineTextAlignment(.leading)
          ProfileChevron()
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("requests.row.\(row.id)")
      .sheet(item: Binding(get: { thread?.chatId == row.chatId && thread?.row == row.id ? thread : nil }, set: { thread = $0 })) {
        WaitingThreadSheet(thread: $0, bot: bot, room: room, title: Copy.handoffTitle(name))
      }
      if row.dismissalTarget != nil { DismissReminder(row: row, room: room) }
      if let request = RequestSections.request(for: row, in: store.list), request.unneeded != nil {
        QuestionFeedback(request: request, store: store).padding(.leading, FaceSize.row + 12)
      }
    }
  }

  private func detail(_ row: WaitingItem) -> String {
    let chat = room.runChats.first { $0.id == row.chatId }
    guard let id = row.groupId ?? chat?.groupId, let group = room.groups.summaries.first(where: { $0.id == id }) else { return row.detail }
    let title = group.title { id in room.groups.bots.first { $0.id == id }?.name ?? "A bot" }
    if row.groupId != nil { return WaitingItem.asks(name, in: title) }
    guard let place = chat?.title, !place.isEmpty, row.detail.hasSuffix(" · \(place)") else { return row.detail }
    return "\(row.detail.dropLast(place.count + 3)) · \(title)"
  }
}

struct PastRequestsSection: View {
  let store: BotRequestsStore
  let open: (String) -> Void

  var body: some View {
    if let list = store.list, list.available, !list.past.isEmpty || list.next != nil {
      Section("Past requests (\(list.past.count))") {
        ForEach(list.past) { row($0) }
        if list.next != nil {
          ProfileAction(store.busy ? "Loading…" : "Load older requests", identifier: "requests.more") { Task { await store.loadMore() } }.disabled(store.busy)
        }
      }
    }
    if let problem = store.readError, !store.fresh {
      Section {
        ProfileFailure(words: "Past requests could not load. \(problem)", identifier: "requests.problem")
        ProfileAction(Copy.tryAgain, identifier: "requests.retry") { Task { await store.refresh() } }.disabled(store.busy)
      }
    }
  }

  private func row(_ request: UserRequest) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { if let card = request.card { open(card) } } label: {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
          Image(systemName: symbol(request.symbol)).font(.system(size: 14)).foregroundStyle(Palette.muted).frame(width: 18).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 3) {
            Text(request.title).font(Typography.body).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
            Text(request.line).font(Typography.caption).foregroundStyle(Palette.muted)
          }
          .multilineTextAlignment(.leading)
          Spacer(minLength: 4)
          Image(systemName: "arrow.up.right").font(.system(size: 12)).foregroundStyle(Palette.muted).accessibilityHidden(true)
        }
        .frame(minHeight: 40)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("requests.past.\(request.id)")
      if request.offersFeedback { QuestionFeedback(request: request, store: store).padding(.leading, 30) }
    }
  }

  private func symbol(_ symbol: UserRequest.Symbol) -> String {
    switch symbol {
    case .secure: "lock"
    case .permission: "checkmark.shield"
    case .question: "bubble.left"
    }
  }
}

private struct QuestionFeedback: View {
  let request: UserRequest
  let store: BotRequestsStore

  private var saved: Bool { request.unneeded == true }
  private var saving: Bool { store.saving == request.id }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if saved {
        Text("Feedback saved").font(Typography.meta).foregroundStyle(Palette.muted).padding(.top, 8).accessibilityIdentifier("requests.saved.\(request.id)")
      } else {
        ProfileAction(saving ? "Saving feedback…" : "You could have found this", color: Palette.muted, identifier: "requests.feedback.\(request.id)") {
          Task { await store.couldHaveFound(request) }
        }
        .disabled(store.saving != nil)
      }
      if saved {
        Text("This does not answer or cancel the question.").font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      if let problem = store.problems[request.id] { ProfileFailure(words: "Feedback could not save. \(problem)") }
    }
  }
}

struct DismissReminder: View {
  let row: WaitingItem
  let room: RoomStore
  @State private var busy = false
  @State private var failed = false

  var body: some View {
    Button("Not now") {
      busy = true
      failed = false
      Task {
        failed = await !room.attention.dismiss(row)
        busy = false
      }
    }.buttonStyle(.borderless).disabled(busy)
    if failed { Text("Couldn’t dismiss this item. Try again.").font(.caption) }
  }
}

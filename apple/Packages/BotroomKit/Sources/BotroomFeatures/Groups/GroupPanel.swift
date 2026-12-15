import BotroomCore
import BotroomDesign
import SwiftUI

struct GroupPanel: View {
  let group: GroupSummary
  let room: RoomStore
  let changes: GroupChangeStore
  let close: () -> Void
  @State private var ask: GroupConfirm?
  @Environment(\.dynamicTypeSize) private var typeSize

  private var directory: GroupRoomStore { room.groups }
  private var title: String { group.title { id in botName(id) } }
  private var connected: Bool { room.connection == .live }
  private var canChange: Bool { connected && changes.canChange }
  private var addable: [GroupChoices.Bot] { directory.choices.bots.filter { !group.bots.contains($0.id) } }
  private var addablePeople: [GroupChoices.Person] {
    guard group.mine == true else { return [] }
    let held = Set(group.people.map(\.key))
    return directory.choices.people.filter { !held.contains($0.key) }
  }

  var body: some View {
    Form {
      header
      peopleSection
      botsSection
      keepingSection
      Section {
        Text("Whoever asks a bot pays for that run, and any work runs on their own computers.")
          .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      } header: { GroupSectionTitle("Runs and costs") }
      .groupRow()
      Section {
        if group.archived {
          Button(changes.sending == .restore ? "Restoring…" : "Restore") { change(.restore, done: "Group restored") }
            .disabled(!canChange).accessibilityIdentifier("group.panel.restore")
        }
        Button(changes.sending == .leave ? "Leaving…" : "Leave group", role: .destructive) { ask = .leave }
          .foregroundStyle(Palette.destructive)
          .disabled(!canChange).accessibilityIdentifier("group.leave")
      }
      .groupRow()
    }
    .groupForm()
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if (changes.problem != nil && ask == nil) || changes.notice != nil || !connected { outcome }
    }
    .font(Typography.body)
    .foregroundStyle(Palette.foreground)
    .task(id: connected) { if connected { await changes.refresh() } }
    .onChange(of: changes.notice) { _, notice in
      if let notice { AccessibilityNotification.Announcement(notice).post() }
    }
    .sheet(item: $ask) { confirm in
      ConfirmSheet(title: confirm.title(title),
                   message: confirm.message(owner: group.mine == true, alone: group.people.count <= 1),
                   confirm: confirm.go, cancel: confirm.keep) {
        await runConfirm(confirm)
      }
    }
  }

  private var header: some View {
    Section {} header: {
      VStack(spacing: 8) {
        GroupFaces(group: group, bots: directory.bots, size: 72)
        Text(title).font(Typography.title).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
          .accessibilityIdentifier("group.panel.title")
        Text(GroupWords.count(group)).font(Typography.meta).foregroundStyle(Palette.muted)
          .accessibilityIdentifier("group.panel.count")
      }
      .foregroundStyle(Palette.foreground).textCase(nil).frame(maxWidth: .infinity)
    }
  }

  private var outcome: some View {
    Group {
      if !connected { Text(Copy.offline).foregroundStyle(Palette.muted) }
      else if let problem = changes.problem {
        GroupChangeProblem(message: problem, fresh: changes.fresh, busy: changes.busy) { await changes.refresh() }
      } else if let notice = changes.notice {
        Label(notice, systemImage: "checkmark").foregroundStyle(Palette.muted).accessibilityIdentifier("group.notice.done")
      }
    }
    .font(Typography.meta)
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 20).padding(.vertical, 12)
    .background(Palette.background)
    .overlay(alignment: .top) { Rectangle().fill(Palette.border).frame(height: 1) }
  }

  private var peopleSection: some View {
    Section {
      ForEach(group.people, id: \.key) { person in
        member(person.name ?? "Someone") { PersonInitials(name: person.name ?? "?", size: 28) } trailing: {
          if person.you {
            Text(group.mine == true ? "You · Owner" : "You").font(Typography.meta).foregroundStyle(Palette.muted)
          } else if group.mine == true {
            remove(.person(key: person.key, name: person.name ?? "Someone"), sending: .removePerson(person.key))
          }
        }
        .frame(minHeight: 32)
      }
      if !addablePeople.isEmpty {
        Menu {
          ForEach(addablePeople) { person in
            Button(person.name) { change(.addPerson(person.key), done: "Added \(person.name)") }
          }
        } label: {
          Label("Add a person", systemImage: "plus").foregroundStyle(Palette.primary)
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading).contentShape(Rectangle())
        }
        #if os(macOS)
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
        #endif
        .disabled(!canChange)
        .accessibilityIdentifier("group.addPerson")
      }
    } header: { GroupSectionTitle("People") }
    .groupRow()
  }

  private var botsSection: some View {
    Section {
      ForEach(group.bots, id: \.self) { id in
        member(botName(id)) { RosterFace(bot: rosterBot(id), size: 28) } trailing: {
          if group.bots.count > 1 { remove(.bot(id: id, name: botName(id)), sending: .removeBot(id)) }
        }
        .frame(minHeight: 32)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("group.bot.\(id)")
      }
      if !addable.isEmpty {
        Menu {
          ForEach(addable) { bot in
            Button(bot.name) { change(.addBot(bot.id), done: "Added \(bot.name)") }
          }
        } label: {
          Label("Add a bot", systemImage: "plus").foregroundStyle(Palette.primary)
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading).contentShape(Rectangle())
        }
        #if os(macOS)
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
        #endif
        .disabled(!canChange)
        .accessibilityIdentifier("group.addBot")
      }
    } header: { GroupSectionTitle("Bots") }
    .groupRow()
  }

  private var keepingSection: some View {
    Section {
      Toggle(isOn: Binding(get: { pendingKeep ?? group.persistent }, set: { value in
        change(.keep(value), done: value ? "This group is kept" : "This group can be tidied")
      })) {
        VStack(alignment: .leading, spacing: 2) {
          Text(GroupWords.keep)
          Text("Off: tidied after 3 quiet days, or a day after its work is done. What mattered goes into the bots’ memory first, and a tidied group can be restored.")
            .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
      }
      .disabled(!canChange)
      .accessibilityIdentifier("group.keep")
    } header: { GroupSectionTitle("Keeping") }
    .groupRow()
  }

  private func member(_ name: String, @ViewBuilder face: () -> some View, @ViewBuilder trailing: () -> some View) -> some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 8))
    return HStack(spacing: 12) {
      face()
      layout {
        Text(name).fixedSize(horizontal: false, vertical: true)
        if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
        trailing()
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private var pendingKeep: Bool? { if case .keep(let value) = changes.sending { value } else { nil } }

  private func remove(_ confirm: GroupConfirm, sending: GroupChange) -> some View {
    Group {
      if changes.sending == sending {
        Text("Removing…").font(Typography.meta).foregroundStyle(Palette.muted)
      } else {
        Button("Remove") { ask = confirm }
          .buttonStyle(.borderless).font(Typography.meta).foregroundStyle(Palette.muted)
          .disabled(!canChange)
          .accessibilityLabel(removeLabel(confirm))
      }
    }
  }

  private func removeLabel(_ confirm: GroupConfirm) -> String {
    switch confirm {
    case .person(_, let name), .bot(_, let name): "Remove \(name)"
    case .leave: "Leave group"
    }
  }

  private func change(_ change: GroupChange, done: String) {
    Task { await changes.make(change, done: done) }
  }

  private func runConfirm(_ confirm: GroupConfirm) async -> ChangeOutcome {
    let landed = await changes.make(confirm.change, done: confirm.done)
    if landed {
      if confirm == .leave {
        close()
        AccessibilityNotification.Announcement(confirm.done).post()
      }
      return .done
    }
    if changes.isSignedOut { return .dropped }
    return .refused(changes.problem ?? "Couldn’t complete this right now. Try again.")
  }

  private func botName(_ id: String) -> String { directory.bots.first { $0.id == id }?.name ?? "A bot" }
  private func rosterBot(_ id: String) -> RosterBot { directory.bots.first { $0.id == id } ?? RosterBot(id: id, name: "A bot") }
}

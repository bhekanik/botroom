import BotroomCore
import BotroomDesign
import SwiftUI

struct NewGroupSheet: View {
  @Bindable var store: NewGroupStore
  let room: RoomStore
  let close: () -> Void
  let open: (String) -> Void
  @FocusState private var writing: Bool
  @Environment(\.dynamicTypeSize) private var typeSize

  private var people: [GroupChoices.Person] { store.choices.people }
  private var chosenPeople: [String] { store.people.map(personName) }
  private var live: Bool { room.connection == .live }
  private var recipient: GroupChoices.Bot? { store.bots.count == 1 ? store.choices.bots.first { $0.id == store.bots[0] } : nil }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          if people.isEmpty, store.fresh {
            VStack(alignment: .leading, spacing: 10) {
              Text("Invite someone first. Groups need at least one other person.").foregroundStyle(Palette.muted)
              Link("Invite someone", destination: room.profile.address.url("/?settings=account")).foregroundStyle(Palette.primary)
            }
            .font(Typography.meta).padding(.vertical, 4)
          }
          ForEach(people) { person in
            choice(person.name, detail: person.email, chosen: store.people.contains(person.key), id: "newGroup.person.\(person.key)") {
              PersonInitials(name: person.name, size: 28)
            } toggle: { store.togglePerson(person.key) }
          }
        } header: {
          GroupSectionTitle("People")
        }
        .groupRow()
        Section {
          ForEach(store.choices.bots) { bot in
            choice(bot.name, detail: bot.mine ? nil : "Shared with you", chosen: store.bots.contains(bot.id), id: "newGroup.bot.\(bot.id)") {
              RosterFace(bot: rosterBot(bot), size: 28)
            } toggle: { store.toggleBot(bot.id) }
          }
        } header: {
          GroupSectionTitle("Bots")
        } footer: {
          if !store.exposed.isEmpty {
            GroupSectionNote { Label(GroupWords.exposure(people: chosenPeople, bots: store.exposed.map(\.name)), systemImage: "person.2") }
              .accessibilityIdentifier("newGroup.exposure")
          }
        }
        .groupRow()
        Section {
          TextField("Group name", text: $store.name, prompt: Text("Name this group (optional)").foregroundStyle(Palette.muted))
            .labelsHidden()
            .onChange(of: store.name) { _, next in
              if next.utf16.count > GroupChangeStore.nameLimit { store.name = String(next.prefix(GroupChangeStore.nameLimit)) }
            }
            .accessibilityIdentifier("newGroup.name")
          Toggle(isOn: $store.keep) {
            VStack(alignment: .leading, spacing: 2) {
              Text(GroupWords.keep)
              Text("Off: tidied after 3 quiet days.").font(Typography.meta).foregroundStyle(Palette.muted)
            }
          }
          .accessibilityIdentifier("newGroup.keep")
        }
        .groupRow()
      }
      .groupForm()
      .font(Typography.body)
      .disabled(store.sending || store.isUnconfirmed)
      .scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .bottom, spacing: 0) { composer }
      .overlay {
        if people.isEmpty, !store.fresh, store.problem == nil {
          Text("Loading people and bots…").font(Typography.meta).foregroundStyle(Palette.muted)
        }
      }
      .navigationTitle(GroupWords.newGroup)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel, action: close).disabled(store.sending).accessibilityIdentifier("newGroup.cancel") }
      }
    }
    #if os(macOS)
    .frame(width: 480, height: 640)
    #endif
    .interactiveDismissDisabled(store.sending || store.isUnconfirmed || !store.text.isEmpty)
    .task { await store.refresh(); finish() }
    .onChange(of: store.created) { finish() }
  }

  private func finish() {
    if let id = store.created { open(id) }
  }

  private var composer: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let problem = store.problem {
        GroupChangeProblem(message: problem, fresh: store.fresh, busy: store.busy) { await store.refresh() }.padding(.horizontal, 8)
      }
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 7) {
          Text("To").foregroundStyle(Palette.muted)
          if let recipient {
            RosterFace(bot: rosterBot(recipient), size: 20)
            Text(recipient.name).foregroundStyle(Palette.foreground).lineLimit(1)
          } else {
            Text(store.bots.isEmpty ? "Choose a bot above" : "People only · type @ to ask a bot").foregroundStyle(Palette.muted)
          }
        }
        .font(Typography.caption).padding(.horizontal, 12).frame(minHeight: 36)
        .accessibilityElement(children: .combine)
        HStack(alignment: .bottom, spacing: 10) {
          TextField("First message", text: $store.text,
                    prompt: Text(store.ready ? "Message the group to start it" : "Choose at least one person and one bot").foregroundStyle(Palette.muted),
                    axis: .vertical)
            .textFieldStyle(.plain).lineLimit(1...5).focused($writing)
            .disabled(store.sending || store.isUnconfirmed)
            .padding(.vertical, 10).padding(.leading, 12)
            .accessibilityLabel("First message").accessibilityIdentifier("newGroup.message")
          Button(action: start) {
            Group {
              if store.sending { Text("…").font(Typography.meta.weight(.semibold)) }
              else { Image(systemName: "arrow.up").font(.system(size: 17, weight: .semibold)) }
            }
            .frame(width: 44, height: 44)
          }
          .buttonStyle(.plain)
          .foregroundStyle(canStart ? Palette.background : Palette.muted.opacity(0.45))
          .background { Circle().fill(canStart ? Palette.foreground : Palette.accent).padding(4) }
          .disabled(!canStart)
          .accessibilityLabel("Start the group").accessibilityIdentifier("newGroup.start")
        }
        .padding(.horizontal, 6).padding(.bottom, 4)
      }
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Palette.border) }
      if !live || !typeSize.isAccessibilitySize {
        Text(live ? "Your first message creates the group." : Copy.offline)
          .font(Typography.caption).foregroundStyle(Palette.muted).frame(maxWidth: .infinity)
      }
    }
    .font(Typography.body)
    .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 10)
    .background(Palette.background)
  }

  private var canStart: Bool { live && store.canCreate }

  private func start() {
    guard canStart else { return }
    Task { await store.create() }
  }

  private func choice(_ name: String, detail: String?, chosen: Bool, id: String, @ViewBuilder face: () -> some View,
                      toggle: @escaping () -> Void) -> some View {
    Button(action: toggle) {
      HStack(spacing: 12) {
        face()
        VStack(alignment: .leading, spacing: 2) {
          Text(name).foregroundStyle(Palette.foreground)
          if let detail { Text(detail).font(Typography.caption).foregroundStyle(Palette.muted) }
        }
        Spacer(minLength: 8)
        if chosen { Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(Palette.primary) }
      }
      .frame(minHeight: 32).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
    .accessibilityIdentifier(id)
  }

  private func personName(_ key: String) -> String { people.first { $0.key == key }?.name ?? "Someone" }
  private func rosterBot(_ bot: GroupChoices.Bot) -> RosterBot {
    room.bots.first { $0.id == bot.id } ?? room.groups.bots.first { $0.id == bot.id } ?? RosterBot(id: bot.id, name: bot.name)
  }
}

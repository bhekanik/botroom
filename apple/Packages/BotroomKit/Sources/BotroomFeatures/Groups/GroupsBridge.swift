import BotroomCore
import BotroomDesign
import SwiftUI

struct StartNewGroup: Equatable {
  let owner: ObjectIdentifier
  let run: @MainActor () -> Void
  nonisolated static func == (lhs: Self, rhs: Self) -> Bool { lhs.owner == rhs.owner }
}

extension EnvironmentValues {
  @Entry var startNewGroup: StartNewGroup? = nil
}

struct NewGroupButton: View {
  @Environment(\.startNewGroup) private var start

  var body: some View {
    Button {
      Haptics.play(.tap)
      start?.run()
    } label: { Label(GroupWords.newGroup, systemImage: "person.2.badge.plus") }
      .disabled(start == nil)
      .help(GroupWords.newGroup)
      .accessibilityIdentifier("home.newGroup")
  }
}

extension View {
  func groupsBridge(room: RoomStore?, selection: Binding<RoomSelection?>, path: Binding<[RoomSelection]>) -> some View {
    modifier(GroupsBridge(room: room, selection: selection, path: path))
  }
}

private struct GroupsBridge: ViewModifier {
  let room: RoomStore?
  @Binding var selection: RoomSelection?
  @Binding var path: [RoomSelection]
  @State private var creating: NewGroupStore?
  @State private var gone = false

  private var present: Set<String>? {
    guard let room, room.groups.fresh else { return nil }
    return Set(room.groups.summaries.map(\.id))
  }

  func body(content: Content) -> some View {
    content
      .environment(\.startNewGroup, room.map { room in StartNewGroup(owner: ObjectIdentifier(room)) { creating = room.groups.startNewGroup() } })
      .sheet(isPresented: Binding(get: { creating != nil }, set: { if !$0 { creating = nil } })) {
        if let creating, let room {
          NewGroupSheet(store: creating, room: room, close: { self.creating = nil }, open: open)
            .foregroundStyle(Palette.foreground).tint(Palette.primary)
            .presentationBackground(Palette.background)
        }
      }
      .onChange(of: present) { closeMissingGroups() }
      #if DEBUG
      .task(id: present) {
        if let present, selection == nil, path.isEmpty, let id = FixtureOption.value("group"), present.contains(id) {
          room?.landOnWaiting(.group(id))
          open(id)
        }
      }
      #endif
      .onChange(of: room?.profile) { creating = nil }
      .alert("This group isn’t available", isPresented: $gone) {
        Button("Go home", role: .cancel) {}
      } message: {
        Text("It may have been left or removed.")
      }
  }

  private func open(_ id: String) {
    creating = nil
    #if os(iOS)
    path = [.group(id)]
    #else
    selection = .group(id)
    #endif
  }

  private func closeMissingGroups() {
    guard let present, let room else { return }
    var missing: [String] = []
    for case .group(let id) in path where !present.contains(id) { missing.append(id) }
    if case .group(let id) = selection, !present.contains(id) { missing.append(id) }
    guard !missing.isEmpty else { return }
    path.removeAll { if case .group(let id) = $0 { missing.contains(id) } else { false } }
    if case .group(let id) = selection, missing.contains(id) { selection = nil }
    if missing.contains(where: { !room.groups.leaving.contains($0) }) { gone = true }
  }
}

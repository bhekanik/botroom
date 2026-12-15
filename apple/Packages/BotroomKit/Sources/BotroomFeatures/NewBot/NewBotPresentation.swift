import BotroomCore
import BotroomDesign
import SwiftUI

struct NewBotPillLabel: View {
  var body: some View {
    Text(Copy.newBot).font(Typography.body.weight(.medium))
      .foregroundStyle(Palette.primaryForeground)
      .padding(.horizontal, 20)
      #if os(iOS)
      .frame(minHeight: 44)
      #else
      .frame(minHeight: 32)
      #endif
      .background(Palette.primary, in: Capsule())
      .contentShape(Capsule())
  }
}

struct NewBotPresentation: ViewModifier {
  let room: RoomStore?
  @Binding var isPresented: Bool
  @Binding var selection: RoomSelection?
  @Binding var path: [RoomSelection]

  func body(content: Content) -> some View {
    content
      .sheet(isPresented: $isPresented) {
        if let room { NewBotView(room: room, opened: open) }
      }
      #if os(macOS)
      .focusedSceneValue(\.newBot, room == nil ? nil : NewBotAction { isPresented = true })
      #endif
      .onChange(of: room?.bots.map(\.id)) { leaveDeletedBots() }
  }

  private func open(_ botId: String) {
    #if os(iOS)
    path = [.bot(botId)]
    #else
    selection = .bot(botId)
    #endif
  }

  private func leaveDeletedBots() {
    guard let room, room.hasLoaded else { return }
    let ids = Set(room.bots.map(\.id))
    func gone(_ place: RoomSelection) -> Bool { if case .bot(let id) = place { !ids.contains(id) } else { false } }
    if path.contains(where: gone) { path.removeAll(where: gone) }
    if let place = selection, gone(place) { selection = nil }
  }
}

#if os(macOS)
struct NewBotAction: Equatable {
  let run: @MainActor () -> Void
  nonisolated static func == (lhs: Self, rhs: Self) -> Bool { true }
}

private enum NewBotKey: FocusedValueKey { typealias Value = NewBotAction }

extension FocusedValues {
  var newBot: NewBotAction? {
    get { self[NewBotKey.self] }
    set { self[NewBotKey.self] = newValue }
  }
}
#endif

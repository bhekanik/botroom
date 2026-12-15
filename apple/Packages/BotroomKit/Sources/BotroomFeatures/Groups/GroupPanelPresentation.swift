import BotroomCore
import BotroomDesign
import SwiftUI

extension View {
  func groupPanel(_ group: GroupSummary, room: RoomStore, isPresented: Binding<Bool>) -> some View {
    modifier(GroupPanelPresentation(group: group, room: room, isPresented: isPresented))
  }
}

private struct GroupPanelPresentation: ViewModifier {
  let group: GroupSummary
  let room: RoomStore
  @Binding var isPresented: Bool
  #if os(macOS)
  @Environment(\.hostedGroupPanel) private var hostedGroupPanel
  #endif

  func body(content: Content) -> some View {
    presented(content)
      #if DEBUG
      .task { if FixtureOption.value("groupPanel") != nil { isPresented = true } }
      #endif
  }

  @ViewBuilder private func presented(_ content: Content) -> some View {
    #if os(iOS)
    content
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) { toggle("info.circle") }
      }
      .sheet(isPresented: $isPresented) {
        NavigationStack {
          GroupPanel(group: group, room: room, changes: room.groups.changes(for: group.id)) { isPresented = false }
            .navigationTitle("Group").navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .confirmationAction) {
                Button(Copy.done) { isPresented = false }.accessibilityLabel("Close group panel").accessibilityIdentifier("group.panel.close")
              }
            }
        }
        .tint(Palette.primary)
        .presentationDetents([.large])
        .presentationBackground(Palette.background)
      }
    #else
    if hostedGroupPanel != nil {
      content
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .toolbar {
          ToolbarItem(placement: .primaryAction) { toggle("sidebar.right").keyboardShortcut("i", modifiers: [.command, .shift]) }
        }
    } else {
      HStack(spacing: 0) {
        content.frame(maxWidth: .infinity, maxHeight: .infinity)
        if isPresented {
          Divider()
          GroupPanel(group: group, room: room, changes: room.groups.changes(for: group.id)) { isPresented = false }.frame(width: 340).frame(maxHeight: .infinity)
        }
      }
      .toolbar {
        ToolbarItem(placement: .primaryAction) { toggle("sidebar.right").keyboardShortcut("i", modifiers: [.command, .shift]) }
      }
    }
    #endif
  }

  private func toggle(_ symbol: String) -> some View {
    Button { isPresented.toggle() } label: { Label("Group panel", systemImage: symbol) }
      .help("Group panel")
      .accessibilityIdentifier("group.panel.toggle")
  }
}

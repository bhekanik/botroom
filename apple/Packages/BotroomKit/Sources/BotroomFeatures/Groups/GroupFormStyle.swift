import BotroomDesign
import SwiftUI

struct GroupSectionTitle: View {
  let text: String
  init(_ text: String) { self.text = text }
  var body: some View {
    Text(text).font(Typography.caption).foregroundStyle(Palette.muted).textCase(nil)
  }
}

struct GroupSectionNote<Content: View>: View {
  @ViewBuilder let content: () -> Content
  var body: some View {
    content().font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
  }
}

struct GroupButtonStyle: ButtonStyle {
  var prominent = false
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(Typography.meta.weight(.medium))
      .foregroundStyle(prominent ? Palette.primaryForeground : Palette.foreground)
      .padding(.horizontal, 14).frame(minHeight: 34)
      .background(prominent ? Palette.primary : Palette.card, in: Capsule())
      .overlay { if !prominent { Capsule().strokeBorder(Palette.border) } }
      .opacity(isEnabled ? configuration.isPressed ? 0.7 : 1 : 0.55)
      #if os(iOS)
      .frame(minHeight: 44)
      #endif
      .contentShape(Rectangle())
  }
}

extension View {
  func groupRow() -> some View { listRowBackground(Palette.card) }
}

#if os(macOS)
struct GroupCardsFormStyle: FormStyle {
  func makeBody(configuration: Configuration) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        ForEach(sections: configuration.content) { section in
          VStack(alignment: .leading, spacing: 6) {
            if !section.header.isEmpty { section.header.padding(.horizontal, 12) }
            if !section.content.isEmpty {
              VStack(alignment: .leading, spacing: 0) {
                ForEach(section.content) { row in
                  if row.id != section.content.first?.id { Rectangle().fill(Palette.border).frame(height: 1).padding(.leading, 12) }
                  row.padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                }
              }
              .background(Palette.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            if !section.footer.isEmpty { section.footer.padding(.horizontal, 12) }
          }
        }
      }
      .padding(16)
    }
    .buttonStyle(.plain)
    .textFieldStyle(.plain)
    .toggleStyle(GroupSwitchStyle())
  }
}

private struct GroupSwitchStyle: ToggleStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 12) {
      configuration.label.frame(maxWidth: .infinity, alignment: .leading)
      Toggle(isOn: configuration.$isOn) { configuration.label }.labelsHidden().toggleStyle(.switch).tint(Palette.toggleOn)
    }
  }
}
#endif

extension View {
  func groupForm() -> some View {
    #if os(macOS)
    formStyle(GroupCardsFormStyle()).background(Palette.background)
    #else
    formStyle(.grouped).scrollContentBackground(.hidden).background(Palette.background)
    #endif
  }
}

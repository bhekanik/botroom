import BotroomDesign
import BotroomFaces
import SwiftUI

enum ProfileTab: String, CaseIterable, Identifiable {
  case details, memory, work, library, computer, trust
  var id: String { rawValue }
  var label: String {
    switch self {
    case .details: "Details"
    case .memory: "Memory"
    case .work: "Work"
    case .library: "Library"
    case .computer: "Computer"
    case .trust: "Trust"
    }
  }

  static func parse(_ raw: String) -> ProfileTab? {
    if raw == "requests" { return .work }
    return ProfileTab(rawValue: raw)
  }
}

@MainActor @Observable
final class ProfileRoute {
  var tab: ProfileTab = .details

  init() {
    #if DEBUG
    if let tab = FixtureOption.value("profileTab").flatMap(ProfileTab.parse) { self.tab = tab }
    #endif
  }
}

struct ProfileTabRow: View {
  @Binding var tab: ProfileTab
  @Environment(\.dynamicTypeSize) private var typeSize
  @ReducedMotion private var reduceMotion
  @Namespace private var pill

  var body: some View {
    Group {
      if typeSize.isAccessibilitySize {
        VStack(spacing: 4) { tabs }
          .frame(maxWidth: .infinity)
      } else {
        ScrollViewReader { proxy in
          ScrollView(.horizontal) {
            HStack(spacing: 4) { tabs }
              .padding(.leading, 4)
              .padding(.trailing, 20)
          }
          .scrollIndicators(.hidden)
          .mask {
            HStack(spacing: 0) {
              Rectangle()
              LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing)
                .frame(width: 24)
            }
          }
          .onChange(of: tab) { _, selected in
            withAnimation(reduceMotion ? nil : TactileMotion.snappy) {
              proxy.scrollTo(selected, anchor: .center)
            }
          }
        }
      }
    }
    .frame(maxWidth: .infinity)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Bot panel")
  }

  private var tabs: some View {
    ForEach(ProfileTab.allCases) { value in
      let selected = tab == value
      Button {
        guard tab != value else { return }
        Haptics.play(.selection)
        withAnimation(reduceMotion ? nil : TactileMotion.snappy) { tab = value }
      } label: {
        Text(value.label)
          .font(Typography.meta.weight(selected ? .semibold : .regular))
          .foregroundStyle(selected ? Palette.foreground : Palette.muted)
          .padding(.horizontal, 14)
          .frame(minHeight: height)
          .background {
            if selected {
              Capsule()
                .fill(Palette.accent)
                .matchedGeometryEffect(id: "profile.tab.pill", in: pill)
            }
          }
          .frame(minHeight: target)
          .contentShape(Rectangle())
      }
      .buttonStyle(TactilePressStyle(scale: 0.96, pressedOpacity: 0.88, hoverCornerRadius: selected ? nil : height / 2, hoverOpacity: 0.55))
      .id(value)
      .accessibilityAddTraits(selected ? .isSelected : [])
      .accessibilityIdentifier("profile.tab.\(value.rawValue)")
    }
  }

  private var height: CGFloat {
    #if os(iOS)
    34
    #else
    28
    #endif
  }
  private var target: CGFloat {
    #if os(iOS)
    44
    #else
    30
    #endif
  }
}

struct TabNotice: View {
  let words: String
  let dismiss: () -> Void

  var body: some View {
    NoticeBar(words: words, dismiss: dismiss)
      .task(id: words) { AccessibilityNotification.Announcement(words).post() }
  }
}

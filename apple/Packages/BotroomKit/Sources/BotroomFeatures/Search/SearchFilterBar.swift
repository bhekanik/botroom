import BotroomCore
import BotroomDesign
import SwiftUI

struct SearchFilterBar: View {
  @Bindable var search: SearchStore
  let bots: [RosterBot]

  private var bot: RosterBot? { bots.first { $0.id == search.filters.bot } }
  private var kinds: [SearchKindFilter] { SearchKindFilter.allCases.filter(search.filters.kinds.contains) }

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 8) {
        SearchChip(label: "Bot", value: bot?.name, clear: { search.filters.bot = nil }) {
          Picker("Bot", selection: $search.filters.bot) {
            Text("Every bot").tag(String?.none)
            ForEach(bots) { Text($0.name).tag(Optional($0.id)) }
          }
        }
        SearchChip(label: "Kind", value: kinds.isEmpty ? nil : kinds.count == 1 ? kinds[0].label : "\(kinds.count) kinds",
                   clear: { search.filters.kinds = [] }) {
          ForEach(SearchKindFilter.allCases) { kind in
            Toggle(kind.label, isOn: Binding {
              search.filters.kinds.contains(kind)
            } set: { on in
              if on { search.filters.kinds.insert(kind) } else { search.filters.kinds.remove(kind) }
            })
          }
        }
        SearchChip(label: "Date", value: search.filters.when?.label, clear: { search.filters.when = nil }) {
          Picker("Date", selection: $search.filters.when) {
            Text("Any time").tag(SearchWhen?.none)
            ForEach(SearchWhen.allCases) { Text($0.label).tag(Optional($0)) }
          }
        }
        if search.people.count > 1 {
          SearchChip(label: "Person", value: search.people.first { $0.key == search.filters.person }?.label,
                     clear: { search.filters.person = nil }) {
            Picker("Person", selection: $search.filters.person) {
              Text("Anyone").tag(String?.none)
              ForEach(search.people) { Text($0.label).tag(Optional($0.key)) }
            }
          }
        }
        SearchChip(label: "Artifact", value: search.filters.artifact.map { id in search.artifacts.first { $0.id == id }?.name ?? "One artifact" },
                   clear: { search.filters.artifact = nil }) {
          Section(artifactHeading) {
            Picker("Artifact", selection: $search.filters.artifact) {
              Text("Any artifact").tag(String?.none)
              ForEach(search.artifacts) { Text($0.name).tag(Optional($0.id)) }
            }
          }
        }
        .disabled(search.filters.bot == nil)
        if search.results.count > 1 {
          SearchChip(label: "Group by", value: search.grouping == .best ? nil : "By \(search.grouping.label.lowercased())",
                     clear: { search.grouping = .best }) {
            Picker("Group by", selection: $search.grouping) {
              ForEach(SearchGrouping.allCases) { Text($0.label).tag($0) }
            }
          }
        }
      }
      .padding(.horizontal, Self.inset)
    }
    .scrollIndicators(.never)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Filters")
  }

  private var artifactHeading: String {
    if search.artifactsLoading { return "Loading…" }
    let name = bot?.name ?? "This bot"
    return search.artifacts.isEmpty ? "\(name) has made no artifacts" : "Made by \(name)"
  }

  #if os(iOS)
  static let inset: CGFloat = 20
  #else
  static let inset: CGFloat = 16
  #endif
}

private struct SearchChip<Options: View>: View {
  let label: String
  let value: String?
  let clear: () -> Void
  @ViewBuilder let options: Options
  @Environment(\.isEnabled) private var enabled

  var body: some View {
    HStack(spacing: 0) {
      Menu {
        options.pickerStyle(.inline).labelsHidden()
      } label: {
        HStack(spacing: 5) {
          Text(value ?? label).lineLimit(1)
          if value == nil { Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)) }
        }
        .padding(.leading, 12)
        .padding(.trailing, value == nil ? 12 : 4)
        .frame(minHeight: Self.height)
        .contentShape(Rectangle())
      }
      .menuStyle(.button)
      .buttonStyle(.plain)
      .menuIndicator(.hidden)
      .accessibilityLabel(Text(value.map { "\(label): \($0)" } ?? label))
      .accessibilityIdentifier("search.filter.\(label)")
      if value != nil {
        Button(action: clear) {
          Image(systemName: "xmark").font(.system(size: 10, weight: .semibold))
            .frame(width: Self.clearWidth, height: Self.height)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text("Clear \(label.lowercased()) filter"))
        .accessibilityIdentifier("search.clear.\(label)")
      }
    }
    .font(Typography.caption)
    .foregroundStyle(value == nil ? Palette.muted : Palette.foreground)
    .background(value == nil ? .clear : Palette.accent, in: Capsule())
    .overlay { Capsule().strokeBorder(value == nil ? Palette.border : Palette.foreground.opacity(0.6), lineWidth: 1) }
    .opacity(enabled ? 1 : 0.5)
    .fixedSize()
    .frame(minHeight: Self.touch)
  }

  #if os(iOS)
  static var height: CGFloat { 36 }
  static var touch: CGFloat { 44 }
  static var clearWidth: CGFloat { 36 }
  #else
  static var height: CGFloat { 26 }
  static var touch: CGFloat { 28 }
  static var clearWidth: CGFloat { 24 }
  #endif
}

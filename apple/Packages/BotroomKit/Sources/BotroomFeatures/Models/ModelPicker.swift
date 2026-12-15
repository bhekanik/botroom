import BotroomCore
import BotroomDesign
import SwiftUI

struct ModelPicker<Header: View, Note: View>: View {
  let title: String
  let entries: [ModelEntry]
  var special: String?
  let selection: ModelRef?
  var specialSelected = false
  let canChange: Bool
  let choose: (ModelRef?) -> Void
  @ViewBuilder var header: () -> Header
  @ViewBuilder var note: () -> Note
  @State private var search = ""
  @State private var sort = ModelSort.recommended
  @Environment(\.dismiss) private var dismiss

  private var groups: [ModelGroup] { ModelGroup.arrange(entries, search: search, sort: sort) }
  private var showsSpecial: Bool {
    guard let special else { return false }
    return search.isEmpty || special.localizedStandardContains(search)
  }

  var body: some View {
    let groups = groups
    List {
      if search.isEmpty { header() }
      if showsSpecial, let special {
        Section {
          Button { pick(nil) } label: {
            HStack { Text(special); Spacer(); if specialSelected { Checkmark() } }.contentShape(Rectangle())
          }
          .buttonStyle(ModelRowStyle())
          .disabled(!canChange)
          .accessibilityAddTraits(specialSelected ? [.isSelected] : [])
          .accessibilityIdentifier("models.option.special")
        } footer: {
          note()
        }
      }
      ForEach(groups) { group in
        Section(group.title) {
          ForEach(group.entries) { entry in
            ModelRow(entry: entry, selected: selection == entry.id) { pick(entry.id) }
              .disabled(!canChange || (entry.disabled != nil && selection != entry.id))
          }
        }
      }
      if ModelSort.hasMeasurements(groups.flatMap(\.entries)) {
        Section {} footer: {
          Text("Intelligence: [Artificial Analysis](https://artificialanalysis.ai/) · Speed: OpenRouter")
            .font(.footnote.weight(.regular)).foregroundStyle(Palette.muted)
        }
      }
    }
    .searchable(text: $search, prompt: "Search models")
    .navigationTitle(title)
    .toolbar {
      ToolbarItem {
        Menu {
          Picker("Sort models", selection: $sort) {
            ForEach(ModelSort.offered(for: entries)) { Text($0.title).tag($0) }
          }
          .pickerStyle(.inline)
        } label: {
          Label("Sort models", systemImage: "arrow.up.arrow.down")
        }
        .accessibilityIdentifier("models.sort")
      }
    }
    .overlay {
      if groups.isEmpty && !showsSpecial {
        if search.isEmpty { ContentUnavailableView("No models available.", systemImage: "cpu") }
        else { ContentUnavailableView("No model matches that search.", systemImage: "magnifyingglass") }
      }
    }
  }

  private func pick(_ ref: ModelRef?) {
    choose(ref)
    dismiss()
  }
}

extension ModelPicker where Header == EmptyView, Note == EmptyView {
  init(title: String, entries: [ModelEntry], special: String? = nil, selection: ModelRef?, specialSelected: Bool = false,
       canChange: Bool, choose: @escaping (ModelRef?) -> Void) {
    self.init(title: title, entries: entries, special: special, selection: selection, specialSelected: specialSelected,
              canChange: canChange, choose: choose) { EmptyView() } note: { EmptyView() }
  }
}

private struct ModelRowStyle: ButtonStyle {
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(isEnabled ? Palette.foreground : Palette.muted)
      .opacity(configuration.isPressed ? 0.6 : 1)
  }
}

private struct Checkmark: View {
  var body: some View { Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityHidden(true) }
}

private struct ModelRow: View {
  let entry: ModelEntry
  let selected: Bool
  let choose: () -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline))
    Button(action: choose) {
      HStack {
        layout {
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
              Text(entry.label)
              if let tier = entry.tier, !typeSize.isAccessibilitySize {
                Text(tier).font(.caption2.weight(.regular)).foregroundStyle(Palette.muted)
                  .padding(.horizontal, 6).padding(.vertical, 1)
                  .overlay { Capsule().strokeBorder(Palette.border) }
              }
            }
            if let tier = entry.tier, typeSize.isAccessibilitySize { Text(tier).font(.footnote).foregroundStyle(Palette.muted) }
            if let words = entry.disabled ?? (entry.detail.isEmpty ? nil : entry.detail) {
              Text(words).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
            }
            if entry.disabled == nil, case .paid(_, _, let cached?) = entry.price {
              Text("Cached input \(cached) per 1M").font(.footnote).foregroundStyle(Palette.muted)
            }
          }
          if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
          price.font(.footnote).foregroundStyle(Palette.muted).monospacedDigit()
        }
        if typeSize.isAccessibilitySize { Spacer(minLength: 8) }
        Checkmark().opacity(selected ? 1 : 0)
      }
      .padding(.vertical, 4)
      .contentShape(Rectangle())
    }
    .buttonStyle(ModelRowStyle())
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(selected ? [.isButton, .isSelected] : [.isButton])
    .accessibilityIdentifier("models.option.\(entry.id.provider)/\(entry.id.model)")
  }

  @ViewBuilder private var price: some View {
    if entry.group != .unavailable {
      switch entry.price {
      case .included: Text("Included")
      case .unknown: Text("Price unknown")
      case .paid(let input, let output, _):
        VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing) {
          Text("\(input) in")
          Text("\(output) out").accessibilityLabel("\(output) out per 1M tokens")
        }
      }
    }
  }
}

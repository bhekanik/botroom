import BotroomCore
import BotroomDesign
import SwiftUI

struct ProfileField<Content: View>: View {
  let label: String
  var hint: String?
  @ViewBuilder var content: () -> Content

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(label).font(Typography.meta.weight(.medium)).accessibilityHidden(true)
      content()
      if let hint { Text(hint).font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct ProfilePicker<Value: Hashable>: View {
  let label: String
  let options: [(value: Value, label: String)]
  @Binding var selection: Value
  let identifier: String

  var body: some View {
    Picker(label, selection: $selection) {
      ForEach(options, id: \.value) { Text($0.label).tag($0.value) }
    }
    .pickerStyle(.menu).labelsHidden().tint(Palette.foreground)
    .accessibilityLabel(label)
    .accessibilityIdentifier(identifier)
  }
}

struct ProfileFormSheet<Content: View>: View {
  let title: String
  let description: String
  let confirm: String
  let busy: String?
  var ready = true
  var problem: String?
  var cancel = Copy.cancel
  var identifier = "panelSheet.confirm"
  var height: CGFloat = 520
  let run: () -> Void
  @ViewBuilder var content: () -> Content
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          SheetTitle(title)
          Text(description).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          content().disabled(busy != nil)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if let problem {
          ProfileProblemText(problem)
            .padding(.horizontal, 16).padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.background)
            .task(id: problem) { AccessibilityNotification.Announcement(problem).post() }
        }
      }
      .background(Palette.background)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(cancel) { dismiss() }.disabled(busy != nil).accessibilityIdentifier("panelSheet.cancel") }
        ToolbarItem(placement: .confirmationAction) {
          Button(action: run) { ActionLabel(busy ?? confirm) }.disabled(busy != nil || !ready).accessibilityIdentifier(identifier)
        }
      }
    }
    .interactiveDismissDisabled(busy != nil)
    #if os(macOS)
    .frame(width: 460, height: height)
    #endif
  }
}

struct SheetTitle: View {
  let title: String
  init(_ title: String) { self.title = title }

  var body: some View {
    Text(title).font(CardLayout.isPhone ? Typography.title : Typography.name).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
  }
}

struct ProfileAction: View {
  let words: String
  var color = Palette.primary
  var identifier: String?
  let run: () -> Void

  init(_ words: String, color: Color = Palette.primary, identifier: String? = nil, run: @escaping () -> Void) {
    self.words = words; self.color = color; self.identifier = identifier; self.run = run
  }

  var body: some View {
    Button(action: run) {
      Text(words).font(Typography.meta).foregroundStyle(color).lineLimit(1).fixedSize()
        .frame(minHeight: CardLayout.isPhone ? 44 : 28).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(identifier ?? words)
  }
}

struct ProfileFailure: View {
  let words: String
  var identifier = "panel.problem"
  var retry: (() -> Void)?

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(words).font(Typography.meta).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier(identifier)
      if let retry { ProfileAction("Check again", identifier: "panel.retry", run: retry) }
    }
  }
}

struct ProfileEmpty: View {
  let words: String
  let identifier: String
  var body: some View {
    Text(words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier(identifier)
  }
}

struct ProfileHeading: View {
  let title: String
  var trailing: String?
  var body: some View {
    HStack {
      Text(title)
      Spacer(minLength: 8)
      if let trailing { Text(trailing).monospacedDigit().fontWeight(.regular) }
    }
  }
}

struct EndingNote: View {
  let ending: DeliveryEnding
  let address: BotroomAddress

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(ending.words()).font(Typography.meta).foregroundStyle(ending.unknown ? Palette.muted : Palette.destructive)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("ending.words")
      if let step = ending.step { ReasonStepNote(step: step, address: address) }
    }
  }
}

struct ReasonStepNote: View {
  let step: ReasonStep
  let address: BotroomAddress

  var body: some View {
    Text(step.text).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
    ForEach(step.buttons, id: \.self) { button in
      WebLink(words: button.rawValue, url: address.url("/?settings=\(button.settings)"), leavesApp: SettingsPlace(rawValue: button.settings) == nil)
    }
    if let billing = step.billing { WebLink(words: billing.label, url: billing.url) }
  }
}

struct WebLink: View {
  let words: String
  let url: URL
  var leavesApp = true

  var body: some View {
    Link(destination: url) {
      HStack(spacing: 4) {
        Text(words).font(Typography.meta).fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading)
        if leavesApp { Image(systemName: "arrow.up.right").font(.system(size: 10, weight: .semibold)).accessibilityHidden(true) }
      }
      .foregroundStyle(Palette.primary)
      .frame(minHeight: CardLayout.isPhone ? 44 : 26)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

struct WrappedRow: Layout {
  var spacing: CGFloat = 4
  var centered = false

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = rows(proposal.width ?? .infinity, subviews)
    return CGSize(width: proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? rows.map(\.width).max() ?? 0,
                  height: rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(0, rows.count - 1)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in rows(bounds.width, subviews) {
      var x = bounds.minX + (centered ? max(0, (bounds.width - row.width) / 2) : 0)
      for index in row.items {
        let size = size(of: subviews[index], width: bounds.width)
        subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

  private func size(of view: LayoutSubviews.Element, width: CGFloat) -> CGSize {
    let ideal = view.sizeThatFits(.unspecified)
    return ideal.width <= width ? ideal : view.sizeThatFits(ProposedViewSize(width: width, height: nil))
  }

  private func rows(_ width: CGFloat, _ subviews: Subviews) -> [Row] {
    var rows: [Row] = []
    for index in subviews.indices {
      let size = size(of: subviews[index], width: width)
      if let last = rows.last, last.width + spacing + size.width <= width {
        rows[rows.count - 1].items.append(index)
        rows[rows.count - 1].width += spacing + size.width
        rows[rows.count - 1].height = max(last.height, size.height)
      } else {
        rows.append(Row(items: [index], width: size.width, height: size.height))
      }
    }
    return rows
  }
}

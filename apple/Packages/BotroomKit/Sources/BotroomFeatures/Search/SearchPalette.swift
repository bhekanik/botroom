#if os(macOS)
import AppKit
import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

enum PaletteItem: Identifiable {
  case bot(RosterBot), group(GroupSummary), result(SearchResult), action(PaletteAction), ask(RosterBot, String), askPick(RosterBot)

  var id: String {
    switch self {
    case .bot(let bot): "bot:\(bot.id)"
    case .group(let group): "group:\(group.id)"
    case .result(let result): "result:\(result.citation)"
    case .action(let action): "action:\(action.id)"
    case .ask(let bot, _): "ask:\(bot.id)"
    case .askPick(let bot): "ask-pick:\(bot.id)"
    }
  }
}

struct PaletteSection: Identifiable {
  let id: String
  let heading: String
  var bot: RosterBot?
  var count: Int?
  let items: [PaletteItem]
}

enum PaletteMove {
  static func next(from current: String?, in ids: [String], by offset: Int) -> String? {
    guard !ids.isEmpty else { return nil }
    guard let current, let index = ids.firstIndex(of: current) else { return offset > 0 ? ids.first : ids.last }
    return ids[(index + offset + ids.count) % ids.count]
  }
}

enum PaletteClose { case cancelled, chose }

@MainActor
final class SearchReturnFocus {
  private weak var view: NSView?
  private let selection: NSRange?

  init(responder: NSResponder?) {
    let editor = responder as? NSTextView
    view = editor?.isFieldEditor == true ? editor?.delegate as? NSView : responder as? NSView
    selection = editor?.selectedRange()
  }

  func restore() {
    guard let view, let window = view.window, window.makeFirstResponder(view),
          let editor = window.firstResponder as? NSTextView, !editor.hasMarkedText(),
          let selection, NSMaxRange(selection) <= editor.string.utf16.count else { return }
    editor.setSelectedRange(selection)
  }
}

struct SearchOverlay<Content: View>: View {
  let presented: Bool
  let dismiss: () -> Void
  @ViewBuilder var content: () -> Content
  @ReducedMotion private var reduced

  var body: some View {
    GeometryReader { space in
      let top = max(24, space.size.height * 0.14)
      ZStack(alignment: .top) {
        if presented {
          Palette.background.opacity(0.55).ignoresSafeArea()
            .contentShape(Rectangle())
            .onTapGesture(perform: dismiss)
            .accessibilityHidden(true)
            .transition(.opacity)
          content()
            .padding(.top, top)
            .transition(reduced ? .opacity : .offset(y: -top).combined(with: .scale(scale: 0.96, anchor: .topTrailing)).combined(with: .opacity))
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
    .allowsHitTesting(presented)
    .accessibilityHidden(!presented)
  }
}

struct SearchPalette: View {
  let room: RoomStore
  let opener: SearchOpener
  let actions: [PaletteAction]
  let close: (PaletteClose) -> Void
  @State private var selected: String?
  @State private var pointer = NSEvent.mouseLocation
  @State private var selectedByPointer = false
  @ReducedMotion private var reduced
  @State private var problem: String?
  @Environment(\.colorScheme) private var scheme

  private var search: SearchStore { room.search }

  private var sections: [PaletteSection] {
    if let ask = search.ask(among: room.bots) {
      let items: [PaletteItem] = switch ask {
      case .bot(let bot, let message): [.ask(bot, message)]
      case .picking(let prefix): search.matching(search.askable(room.bots), query: prefix).map(PaletteItem.askPick)
      }
      return items.isEmpty ? [] : [PaletteSection(id: "ask", heading: SearchWords.askHeading, items: items)]
    }
    var sections: [PaletteSection] = []
    let bots = search.botMatches(room.bots).map(PaletteItem.bot)
      + search.groupMatches(room.groups.summaries, bots: room.groups.bots).map(PaletteItem.group)
    if !bots.isEmpty { sections.append(PaletteSection(id: "bots", heading: SearchWords.botsHeading, items: bots)) }
    if search.isActive {
      for group in SearchGroup.arrange(search.results, by: search.grouping, zone: room.timeZone ?? .current) {
        sections.append(PaletteSection(id: "results:\(group.id)", heading: group.label ?? SearchWords.summary(search.results),
                                       bot: room.bots.first { $0.id == group.botId }, count: group.label == nil ? nil : group.results.count,
                                       items: group.results.map(PaletteItem.result)))
      }
    }
    let shown = search.filters.isEmpty
      ? actions.filter { $0.matches(search.query) } : []
    if !shown.isEmpty { sections.append(PaletteSection(id: "actions", heading: SearchWords.actionsHeading, items: shown.map(PaletteItem.action))) }
    return sections
  }

  var body: some View {
    let sections = sections
    let ids = sections.flatMap(\.items).map(\.id)
    let current = selected.flatMap { ids.contains($0) ? $0 : nil } ?? ids.first
    VStack(spacing: 0) {
      HStack(spacing: 10) {
        Image(systemName: "magnifyingglass").font(.system(size: 15)).foregroundStyle(Palette.muted).accessibilityHidden(true)
        ZStack(alignment: .leading) {
          if search.query.isEmpty {
            Text(SearchWords.placeholder).font(Typography.body).foregroundStyle(Palette.muted)
              .allowsHitTesting(false).accessibilityHidden(true)
          }
          PaletteField(text: Binding { search.query } set: { search.query = String($0.prefix(500)) },
                       placeholder: SearchWords.placeholder, label: SearchWords.fieldLabel,
                       move: { offset in
                         selectedByPointer = false
                         selected = PaletteMove.next(from: current, in: ids, by: offset)
                       },
                       submit: { if let item = sections.flatMap(\.items).first(where: { $0.id == current }) { choose(item) } },
                       cancel: { close(.cancelled) })
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .padding(.horizontal, 16)
      .frame(height: 52)
      if search.isActive || !search.filters.isEmpty {
        SearchFilterBar(search: search, bots: room.bots).padding(.bottom, 10)
      }
      Divider().overlay(Palette.border)
      list(sections, current: current)
      if let problem {
        Divider().overlay(Palette.border)
        Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 16).padding(.vertical, 10).accessibilityIdentifier("search.problem")
      }
    }
    .frame(width: 620)
    .background(Palette.card.opacity(0.94))
    .botroomGlass(in: RoundedRectangle(cornerRadius: 14, style: .continuous), interactive: false)
    .shadow(color: .black.opacity(scheme == .dark ? 0 : 0.18), radius: 24, y: 10)
    .foregroundStyle(Palette.foreground)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(SearchWords.title)
    .accessibilityAddTraits(.isModal)
    .accessibilityIdentifier("search.palette")
    .task { await room.services.tools.workspace.watch() }
    .onChange(of: search.query) { selected = nil; selectedByPointer = false; problem = nil }
    .onChange(of: search.phase) { _, phase in
      guard phase == .loaded else { return }
      AccessibilityNotification.Announcement(search.results.isEmpty ? SearchWords.nothing : SearchWords.summary(search.results)).post()
    }
  }

  private func list(_ sections: [PaletteSection], current: String?) -> some View {
    ScrollViewReader { reader in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(sections) { section in
            SearchHeading(text: section.heading, bot: section.bot, count: section.count)
              .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 4)
            ForEach(section.items) { item in
              paletteRow(item, selected: item.id == current)
            }
          }
          if search.ask(among: room.bots) == nil { SearchStatus(search: search, bots: room.bots, othersShown: sections.contains { !$0.id.hasPrefix("results") }) }
        }
        .padding(.bottom, 8)
      }
      .frame(maxHeight: 440)
      .fixedSize(horizontal: false, vertical: true)
      .onChange(of: current) { _, id in
        if let id, !selectedByPointer { reader.scrollTo(id) }
      }
    }
  }

  private func paletteRow(_ item: PaletteItem, selected isSelected: Bool) -> some View {
    Button {
      Haptics.play(.tap)
      choose(item)
    } label: {
      label(item)
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
          RoundedRectangle(cornerRadius: 8, style: .continuous)
            .fill(isSelected ? Palette.accent : .clear)
            .animation(reduced ? nil : TactileMotion.hover, value: isSelected)
        }
        .contentShape(Rectangle())
    }
    .buttonStyle(TactilePressStyle(scale: 0.99, pressedOpacity: 0.9))
    .padding(.horizontal, 6)
    .onContinuousHover { phase in
      guard case .active = phase, NSEvent.mouseLocation != pointer else { return }
      pointer = NSEvent.mouseLocation
      selectedByPointer = true
      selected = item.id
    }
    .accessibilityAddTraits(isSelected ? .isSelected : [])
    .id(item.id)
  }

  @ViewBuilder private func label(_ item: PaletteItem) -> some View {
    switch item {
    case .bot(let bot): SearchBotRow(bot: bot, size: FaceSize.header, formerly: search.formerName(of: bot))
    case .ask(let bot, let message): AskRow(bot: bot, message: message, size: FaceSize.header)
    case .askPick(let bot): AskRow(bot: bot, message: nil, size: FaceSize.header)
    case .group(let group): SearchGroupRow(group: group, bots: room.groups.bots, size: FaceSize.header)
    case .result(let result):
      SearchResultRow(result: result, bot: room.bots.first { $0.id == result.botId }, terms: search.terms, timeZone: room.timeZone,
                      opensHere: opener.opensHere(result), showsBot: search.grouping != .bot)
    case .action(let action):
      HStack(spacing: 12) {
        Image(systemName: action.symbol).foregroundStyle(Palette.muted).frame(width: FaceSize.header)
        Text(action.label).font(Typography.body)
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("search.action.\(action.id)")
    }
  }

  private func choose(_ item: PaletteItem) {
    switch item {
    case .bot(let bot): opener.open(bot: bot.id)
    case .group(let group): opener.go(.group(group.id))
    case .result(let result):
      guard opener.target(of: result) != nil else { return }
      opener.open(result)
    case .action(let action):
      if let perform = action.perform {
        guard !room.services.dreams.busy else { return }
        problem = nil
        Task {
          if let failed = await perform() {
            problem = failed
            AccessibilityNotification.Announcement(failed).post()
          } else {
            if let done = action.done { AccessibilityNotification.Announcement(done).post() }
            close(.chose)
          }
        }
        return
      }
      action.run()
    case .askPick(let bot):
      search.query = "@\(bot.name) "
      return
    case .ask(let bot, let message):
      guard !message.isEmpty else { return }
      guard opener.ask(bot, message) else { problem = SearchWords.notAsked(bot.name); return }
    }
    close(.chose)
  }
}

struct PaletteField: NSViewRepresentable {
  @Binding var text: String
  let placeholder: String
  let label: String
  let move: (Int) -> Void
  let submit: () -> Void
  let cancel: () -> Void

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeNSView(context: Context) -> Field {
    let field = Field()
    field.delegate = context.coordinator
    field.isBordered = false
    field.drawsBackground = false
    field.focusRingType = .none
    field.cell?.usesSingleLineMode = false
    field.cell?.wraps = false
    field.cell?.isScrollable = true
    field.font = NSFont(name: "Geist", size: 16) ?? .systemFont(ofSize: 16)
    field.setAccessibilityLabel(label)
    field.setAccessibilityIdentifier("search.field")
    return field
  }

  func updateNSView(_ field: Field, context: Context) {
    context.coordinator.owner = self
    field.textColor = NSColor(Palette.foreground)
    field.setAccessibilityPlaceholderValue(placeholder)
    if field.stringValue != text, (field.currentEditor() as? NSTextView)?.hasMarkedText() != true {
      field.stringValue = text
      field.currentEditor()?.selectedRange = NSRange(location: (text as NSString).length, length: 0)
    }
  }

  final class Field: NSTextField {
    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      guard let window else { return }
      DispatchQueue.main.async { [weak self, weak window] in
        guard let self, self.window === window else { return }
        window?.makeFirstResponder(self)
        currentEditor()?.selectedRange = NSRange(location: (stringValue as NSString).length, length: 0)
      }
    }
  }

  @MainActor final class Coordinator: NSObject, NSTextFieldDelegate {
    var owner: PaletteField
    init(_ owner: PaletteField) { self.owner = owner }

    func controlTextDidChange(_ notification: Notification) {
      guard let field = notification.object as? NSTextField else { return }
      owner.text = field.stringValue
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
      switch selector {
      case #selector(NSResponder.moveUp(_:)): owner.move(-1)
      case #selector(NSResponder.moveDown(_:)): owner.move(1)
      case #selector(NSResponder.insertNewline(_:)): owner.submit()
      case #selector(NSResponder.cancelOperation(_:)): owner.cancel()
      default: return false
      }
      return true
    }
  }
}
#endif

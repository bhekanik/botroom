#if os(iOS)
import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct SearchSheet: View {
  let room: RoomStore
  let opener: SearchOpener
  var actions: [PaletteAction] = []
  let choose: (@escaping () -> Void) -> Void
  let close: () -> Void
  @FocusState private var focused: Bool
  @State private var problem: String?

  private var search: SearchStore { room.search }

  var body: some View {
    let bots = search.botMatches(room.bots)
    let groups = search.groupMatches(room.groups.summaries, bots: room.groups.bots)
    let ask = search.ask(among: room.bots)
    let shown = search.filters.isEmpty ? actions.filter { $0.matches(search.query) } : []
    VStack(spacing: 0) {
      field
      if search.isActive || !search.filters.isEmpty {
        SearchFilterBar(search: search, bots: room.bots).padding(.bottom, 4)
      }
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if let ask { askRows(ask) } else {
          if !bots.isEmpty || !groups.isEmpty {
            heading(SearchHeading(text: SearchWords.botsHeading))
            ForEach(bots) { bot in
              row { opener.open(bot: bot.id) } label: { SearchBotRow(bot: bot, size: FaceSize.roster, formerly: search.formerName(of: bot)) }
            }
            ForEach(groups) { group in
              row { opener.go(.group(group.id)) } label: { SearchGroupRow(group: group, bots: room.groups.bots, size: FaceSize.roster) }
            }
          }
          if search.isActive {
            ForEach(SearchGroup.arrange(search.results, by: search.grouping, zone: room.timeZone ?? .current)) { group in
              heading(SearchHeading(text: group.label ?? SearchWords.summary(search.results),
                                    bot: room.bots.first { $0.id == group.botId }, count: group.label == nil ? nil : group.results.count))
              ForEach(group.results) { result in resultRow(result) }
            }
          }
          if !shown.isEmpty {
            heading(SearchHeading(text: SearchWords.actionsHeading))
            ForEach(shown) { action in
              let label = HStack(spacing: 12) {
                Image(systemName: action.symbol).foregroundStyle(Palette.muted).frame(width: FaceSize.roster)
                Text(action.label).font(Typography.body).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
              }
              .contentShape(Rectangle())
              .accessibilityElement(children: .combine)
              .accessibilityIdentifier("search.action.\(action.id)")
              if let work = action.perform {
                Button { start(action, work) } label: { label.padding(.vertical, 12).padding(.horizontal, 20) }
                  .buttonStyle(SearchRowStyle())
                  .disabled(room.services.dreams.busy)
              } else {
                row { action.run() } label: { label }
              }
            }
            if let problem, ask == nil {
              Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).padding(.horizontal, 20).padding(.vertical, 12)
                .accessibilityIdentifier("search.problem")
            }
          }
          SearchStatus(search: search, bots: room.bots, othersShown: !bots.isEmpty || !groups.isEmpty || !shown.isEmpty)
          }
        }
        .padding(.bottom, 20)
        .id(ask == nil)
      }
      .scrollDismissesKeyboard(.immediately)
      .accessibilityIdentifier("search.results")
    }
    .background(Palette.background)
    .foregroundStyle(Palette.foreground)
    .tint(Palette.primary)
    .onAppear { focused = true }
    .task { await room.services.tools.workspace.watch() }
    .onChange(of: search.query) { problem = nil }
    .onChange(of: search.phase) { _, phase in
      if phase == .loaded { AccessibilityNotification.Announcement(announcement).post() }
    }
  }

  private var announcement: String { search.results.isEmpty ? SearchWords.nothing : SearchWords.summary(search.results) }

  private var field: some View {
    HStack(spacing: 12) {
      HStack(spacing: 0) {
        Image(systemName: "magnifyingglass").foregroundStyle(Palette.muted).accessibilityHidden(true)
          .padding(.trailing, 8)
        TextField(SearchWords.placeholder, text: Binding { search.query } set: { search.query = String($0.prefix(500)) })
          .font(Typography.body)
          .focused($focused)
          .submitLabel(.search)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .accessibilityLabel(SearchWords.fieldLabel)
          .accessibilityIdentifier("search.field")
        if !search.query.isEmpty {
          Button {
            Haptics.play(.soft)
            search.query = ""
            focused = true
          } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.muted)
              .frame(width: 44, height: 44).contentShape(Rectangle())
          }
          .buttonStyle(TactileIconStyle(scale: 0.88, hoverSize: 28))
          .accessibilityLabel("Clear search")
        }
      }
      .padding(.leading, 14).padding(.trailing, search.query.isEmpty ? 6 : 0)
      .frame(minHeight: 44)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.border, lineWidth: 1) }
      Button(Copy.cancel) {
        Haptics.play(.soft)
        close()
      }
        .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 10))
        .font(Typography.body)
        .foregroundStyle(Palette.primary)
        .frame(minHeight: 44)
        .keyboardShortcut(.cancelAction)
        .accessibilityIdentifier("search.cancel")
    }
    .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 8)
    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
  }

  @ViewBuilder private func askRows(_ ask: SearchAsk) -> some View {
    heading(SearchHeading(text: SearchWords.askHeading))
    switch ask {
    case .bot(let bot, let message):
      Button {
        guard !message.isEmpty else { return }
        if opener.ask(bot, message) { close() } else { problem = SearchWords.notAsked(bot.name) }
      } label: { AskRow(bot: bot, message: message, size: FaceSize.roster).padding(.vertical, 12).padding(.horizontal, 20) }
        .buttonStyle(SearchRowStyle())
        .disabled(message.isEmpty)
    case .picking(let prefix):
      ForEach(search.matching(search.askable(room.bots), query: prefix)) { bot in
        Button { search.query = "@\(bot.name) "; focused = true } label: {
          AskRow(bot: bot, message: nil, size: FaceSize.roster).padding(.vertical, 12).padding(.horizontal, 20)
        }
        .buttonStyle(SearchRowStyle())
      }
    }
    if let problem {
      Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).padding(.horizontal, 20).padding(.vertical, 12)
        .accessibilityIdentifier("search.problem")
    }
  }

  private func heading(_ heading: SearchHeading) -> some View {
    heading.padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 2)
  }

  @ViewBuilder private func resultRow(_ result: SearchResult) -> some View {
    let label = SearchResultRow(result: result, bot: room.bots.first { $0.id == result.botId }, terms: search.terms, timeZone: room.timeZone,
                                opensHere: opener.opensHere(result), showsBot: search.grouping != .bot, lines: 3)
    if opener.target(of: result) == nil {
      label.padding(.vertical, 12).padding(.horizontal, 20)
    } else {
      row { opener.open(result) } label: { label }
    }
  }

  private func start(_ action: PaletteAction, _ work: @escaping @MainActor () async -> String?) {
    problem = nil
    Task {
      if let failed = await work() {
        problem = failed
        AccessibilityNotification.Announcement(failed).post()
      } else {
        if let done = action.done { AccessibilityNotification.Announcement(done).post() }
        close()
      }
    }
  }

  private func row(action: @escaping () -> Void, @ViewBuilder label: () -> some View) -> some View {
    Button {
      Haptics.play(.tap)
      choose(action)
    } label: {
      label().padding(.vertical, 12).padding(.horizontal, 20)
    }
    .buttonStyle(SearchRowStyle())
  }
}

private struct SearchRowStyle: ButtonStyle {
  @ReducedMotion private var reduceMotion

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .background(configuration.isPressed ? Palette.accent : .clear)
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.99 : 1)
      .animation(reduceMotion ? nil : TactileMotion.press, value: configuration.isPressed)
      .overlay(alignment: .bottom) { Palette.border.opacity(0.5).frame(height: 0.5).padding(.leading, 20) }
  }
}
#endif

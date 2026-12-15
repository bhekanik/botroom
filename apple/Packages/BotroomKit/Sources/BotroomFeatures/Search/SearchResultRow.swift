import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct SearchResultRow: View {
  let result: SearchResult
  let bot: RosterBot?
  let terms: SearchTerms
  let timeZone: TimeZone?
  let opensHere: Bool
  var showsBot = true
  var lines = 2
  @Environment(\.dynamicTypeSize) private var typeSize

  private var sentence: String { terms.sentence(in: result.snippet) }
  private var date: String? { result.date.map { RosterTime.label($0, timeZone: timeZone) } }

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      if showsBot {
        Group {
          if let bot { RosterFace(bot: bot, size: Self.faceSize) } else { Color.clear }
        }
        .frame(width: Self.faceSize, height: Self.faceSize)
      }
      VStack(alignment: .leading, spacing: 3) {
        head
        Text(snippet)
          .font(Typography.meta)
          .lineLimit(typeSize.isAccessibilitySize ? 6 : lines)
          .multilineTextAlignment(.leading)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
    .contentShape(Rectangle())
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(Self.spoken(result, terms: terms, date: date, showsBot: showsBot)))
    .accessibilityHint(result.botId != nil && !opensHere ? SearchWords.opensOnWeb : "")
    .accessibilityIdentifier("search.result.\(result.citation)")
  }

  @ViewBuilder private var head: some View {
    let layout = typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
      : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 6))
    layout {
      if showsBot, let name = result.botName {
        Text(name).foregroundStyle(Palette.foreground).lineLimit(1)
      }
      Text(result.kind.label).foregroundStyle(Palette.muted).fixedSize()
      if result.botId != nil, !opensHere {
        Image(systemName: "arrow.up.right").imageScale(.small).foregroundStyle(Palette.muted)
      }
      if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
      if let date { Text(date).foregroundStyle(Palette.muted).monospacedDigit().fixedSize() }
    }
    .font(Typography.caption)
  }

  private var snippet: AttributedString {
    terms.parts(of: sentence).reduce(into: AttributedString()) { text, part in
      var run = AttributedString(part.text)
      run.foregroundColor = part.match ? Palette.foreground : Palette.muted
      if part.match { run.font = Typography.meta.weight(.semibold) }
      text += run
    }
  }

  static func spoken(_ result: SearchResult, terms: SearchTerms, date: String?, showsBot: Bool = true) -> String {
    let head = [result.kind.label, showsBot ? result.botName : nil, date].compactMap { $0 }.joined(separator: ", ")
    return "\(head): \(terms.sentence(in: result.snippet))"
  }

  #if os(iOS)
  static let faceSize = FaceSize.row
  #else
  static let faceSize = FaceSize.header
  #endif
}

struct SearchBotRow: View {
  let bot: RosterBot
  let size: CGFloat
  var formerly: String? = nil

  var body: some View {
    HStack(spacing: 12) {
      RosterFace(bot: bot, size: size)
      VStack(alignment: .leading, spacing: 1) {
        Text(bot.name).font(Typography.name).lineLimit(1)
        if let formerly { Text(SearchWords.formerly(formerly)).font(Typography.caption).foregroundStyle(Palette.muted).lineLimit(1) }
      }
      Spacer(minLength: 8)
      if let activity = bot.activity, RosterRow.working.contains(activity.state), let label = activity.label, !label.isEmpty {
        Text(label).font(Typography.caption).foregroundStyle(Palette.muted).lineLimit(1)
      }
    }
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("search.bot.\(bot.id)")
  }
}

struct SearchGroupRow: View {
  let group: GroupSummary
  let bots: [RosterBot]
  let size: CGFloat

  var body: some View {
    HStack(spacing: 12) {
      GroupFaces(group: group, bots: bots, size: size)
      Text(group.title { id in bots.first { $0.id == id }?.name ?? "A bot" }).font(Typography.name).lineLimit(1)
      Spacer(minLength: 8)
      Text(group.bots.count == 1 ? "1 bot" : "\(group.bots.count) bots").font(Typography.caption).foregroundStyle(Palette.muted)
    }
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("search.group.\(group.id)")
  }
}

struct SearchHeading: View {
  let text: String
  var bot: RosterBot?
  var count: Int?

  var body: some View {
    HStack(spacing: 8) {
      if let bot { RosterFace(bot: bot, size: FaceSize.transcript) }
      Text(text)
      if let count { Text("\(count)").monospacedDigit() }
    }
    .font(Typography.caption)
    .foregroundStyle(Palette.muted)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

struct SearchStatus: View {
  let search: SearchStore
  let bots: [RosterBot]
  let othersShown: Bool

  private var bot: RosterBot? { bots.first { $0.id == search.filters.bot } }

  var body: some View {
    switch search.phase {
    case .idle:
      if !othersShown {
        message(SearchWords.invitation, detail: SearchWords.invitationDetail)
      }
    case .waiting:
      if search.results.isEmpty { note(SearchWords.searching) }
    case .rebuilding:
      note(SearchWords.rebuilding)
    case .offline:
      note(Copy.offline)
    case .unreachable:
      retry(Copy.unreachable)
    case .failed:
      retry(SearchWords.failed)
    case .loaded:
      if search.results.isEmpty, !othersShown { nothing }
    }
  }

  @ViewBuilder private var nothing: some View {
    if let bot {
      message(SearchWords.nothingInBot, detail: SearchWords.anotherBot(bot.name), face: bot, button: SearchWords.everyBot) {
        search.filters.bot = nil
      }
    } else if !search.filters.isEmpty {
      message(SearchWords.nothing, detail: SearchWords.fewerFilters, button: SearchWords.clearFilters) {
        search.filters = SearchFilters()
      }
    } else {
      message(SearchWords.nothing, detail: SearchWords.otherWords)
    }
  }

  private func note(_ text: String) -> some View {
    Text(text).font(Typography.meta).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
      .frame(maxWidth: .infinity).padding(.vertical, 24).padding(.horizontal, 24)
      .accessibilityIdentifier("search.status")
  }

  private func retry(_ text: String) -> some View {
    VStack(spacing: 4) {
      Text(text).font(Typography.meta).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
        .accessibilityIdentifier("search.status")
      CardButton(label: Copy.tryAgain, kind: .secondary, identifier: "search.retry") { search.retry() }
        .fixedSize()
        .padding(.top, 8)
    }
    .frame(maxWidth: .infinity).padding(24)
  }

  private func message(_ title: String, detail: String, face: RosterBot? = nil, button: String? = nil,
                       action: @escaping () -> Void = {}) -> some View {
    VStack(spacing: 6) {
      if let face { RosterFace(bot: face, size: FaceSize.hero).padding(.bottom, 6) }
      Text(title).font(Typography.title).accessibilityIdentifier("search.status")
      Text(detail).font(Typography.meta).foregroundStyle(Palette.muted)
      if let button {
        CardButton(label: button, kind: .secondary, identifier: "search.widen", action: action)
          .fixedSize()
          .padding(.top, 10)
      }
    }
    .multilineTextAlignment(.center)
    .frame(maxWidth: .infinity).padding(.horizontal, 32).padding(.vertical, 28)
  }
}

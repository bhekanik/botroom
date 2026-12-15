import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct RosterRow: View {
  let bot: RosterBot
  var faceSize: CGFloat
  var timeZone: TimeZone?
  enum Style { case recent, pinned, portrait }
  var style: Style = .recent
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize

  #if os(macOS)
  private static let portraitSize: CGFloat = 60
  private static let portraitPadding: CGFloat = 10
  private static let dotCorner = Alignment.topLeading
  #else
  private static let portraitSize: CGFloat = 68
  private static let portraitPadding: CGFloat = 6
  private static let dotCorner = Alignment.topTrailing
  #endif

  private var expandedPin: Bool { style == .pinned && dynamicTypeSize.isAccessibilitySize }

  private var isOnCall: Bool {
    CallCoordinator.installed?.activeBotId == bot.id && CallCoordinator.installed?.isCallActive == true
  }

  var body: some View {
    Group {
      if style == .portrait {
        VStack(spacing: 6) {
          RosterFace(bot: bot, size: Self.portraitSize)
            .overlay(alignment: Self.dotCorner) {
              if let signal = bot.roster?.signal {
                RosterSignalDot(signal: signal, diameter: 9)
                  .background(Circle().fill(Palette.background).padding(-2))
                  .offset(x: Self.dotCorner == .topLeading ? 2 : -2, y: 8)
              }
            }
          words
        }
        .multilineTextAlignment(.center)
        .padding(.vertical, Self.portraitPadding)
        .frame(maxWidth: .infinity, alignment: .top)
      } else {
        let row = HStack(spacing: 0) {
          Color.clear
            .frame(width: Self.dotSlot, height: 6)
            .overlay(alignment: .leading) { RosterSignalDot(signal: bot.roster?.signal) }
          RosterFace(bot: bot, size: style == .pinned ? 48 : faceSize)
            .padding(.trailing, 12)
          words
        }
        if expandedPin {
          VStack(alignment: .leading, spacing: 5) {
            row
            preview
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.vertical, 8)
        } else {
          row
            .padding(.vertical, 8)
            .frame(minHeight: style == .pinned ? 66 : 52)
        }
      }
    }
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityLabel(Text(Self.spoken(bot, line: statusLine, time: timeLabel)))
    .accessibilityIdentifier("roster.\(bot.name)")
  }

  private var words: some View {
    VStack(alignment: style == .portrait ? .center : .leading, spacing: style == .portrait ? 2 : 5) {
      #if os(macOS)
      if style == .pinned && !expandedPin {
        ViewThatFits(in: .horizontal) {
          title(inlineTime: true)
          VStack(alignment: .leading, spacing: 5) {
            title(inlineTime: false)
            timestamp
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      } else {
        title(inlineTime: style == .recent)
      }
      #else
      title(inlineTime: style != .portrait && !expandedPin)
      #endif
      if expandedPin { timestamp } else { preview }
    }
  }

  private func title(inlineTime: Bool) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 6) {
      Text(bot.name)
        .font(nameFont.weight(bot.roster?.signal != nil || bot.roster?.waiting != nil ? .semibold : .regular))
        .lineLimit(style == .recent ? 1 : nil)
        .fixedSize(horizontal: false, vertical: true)
      if isOnCall {
        Image(systemName: "phone.fill")
          .font(.system(size: 10, weight: .semibold))
          .foregroundStyle(Palette.destructive)
          .accessibilityHidden(true)
      }
      if bot.notificationsMuted == true {
        Image(systemName: "bell.slash.fill")
          .font(.system(size: 9, weight: .medium))
          .foregroundStyle(Palette.muted)
      }
      if inlineTime {
        Spacer(minLength: 8)
        timestamp
      }
    }
  }

  @ViewBuilder private var timestamp: some View {
    if let time = timeLabel {
      Text(time)
        .font(ConversationAppearance.caption)
        .monospacedDigit()
        .foregroundStyle(Palette.muted)
        .lineLimit(expandedPin ? nil : 1)
    }
  }

  @ViewBuilder private var preview: some View {
    if let line = visibleLine {
      Text(WaitingWords.shown(line))
        .font(style == .portrait ? Typography.caption : ConversationAppearance.preview)
        .fontWeight(WaitingWords.weight(bot.roster?.waiting))
        .foregroundStyle(WaitingWords.color(bot.roster?.waiting, signal: bot.roster?.signal))
        .lineLimit(previewLines)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  var visibleLine: String? {
    #if os(macOS)
    if style == .portrait {
      if let waiting = bot.roster?.waiting { return waiting.label }
      if isOnCall { return statusLine }
      if bot.roster?.signal == .failure { return Copy.signalFailure }
      return Self.activeLine(for: bot)
    }
    #endif
    return statusLine
  }

  private var nameFont: Font {
    #if os(iOS)
    style == .portrait ? Typography.meta : ConversationAppearance.name
    #else
    style == .recent ? ConversationAppearance.name : Typography.body
    #endif
  }

  private var previewLines: Int? {
    #if os(macOS)
    if style == .portrait && bot.roster?.signal == .failure { return nil }
    #endif
    if dynamicTypeSize.isAccessibilitySize && (style == .pinned || bot.roster?.signal != nil) { return nil }
    if bot.roster?.waiting != nil { return style == .recent ? 2 : nil }
    return style == .portrait ? 2 : 1
  }

  #if os(iOS)
  static let dotSlot: CGFloat = 12
  #else
  static let dotSlot: CGFloat = 10
  #endif

  private var statusLine: String? { isOnCall ? "On a call" : Self.line(for: bot) }

  static func line(for bot: RosterBot) -> String? {
    if let waiting = bot.roster?.waiting { return waiting.label }
    return activeLine(for: bot) ?? bot.preview
  }

  private static func activeLine(for bot: RosterBot) -> String? {
    guard let activity = bot.activity, working.contains(activity.state), let label = activity.label, !label.isEmpty else { return nil }
    return label
  }

  static let working: Set<String> = ["thinking", "writing", "working", "helping", "dreaming"]

  private var timeLabel: String? {
    bot.roster?.lastMessageAt.map { RosterTime.label($0, timeZone: timeZone) }
  }

  static func spoken(_ bot: RosterBot, line: String?, time: String?) -> String {
    [bot.name, bot.roster?.waiting == nil ? bot.roster?.signal.map(RosterSignalDot.label) : nil, bot.roster?.pinned == true ? Copy.pinnedSection : nil,
     bot.notificationsMuted == true ? Copy.notificationsMuted : nil, time, line]
      .compactMap { $0 }.joined(separator: ", ")
  }
}

enum WaitingWords {
  static func shown(_ line: String) -> String {
    line.replacing(#/ · (\d+) waiting$/#) { " ·\u{a0}\($0.output.1)\u{a0}waiting" }
  }

  static func weight(_ waiting: RosterWaiting?) -> Font.Weight { waiting == nil ? .regular : .medium }

  static func color(_ waiting: RosterWaiting?, signal: RosterSignal?) -> Color {
    guard waiting != nil else { return Palette.muted }
    return signal == .failure ? Palette.destructive : Palette.foreground
  }
}

struct RosterSignalDot: View {
  let signal: RosterSignal?
  var diameter: CGFloat = 6

  var body: some View {
    if let signal {
      Circle()
        .fill(Self.color(signal))
        .frame(width: diameter, height: diameter)
        .help(Self.label(signal))
        .accessibilityHidden(true)
    }
  }

  static func color(_ signal: RosterSignal) -> Color {
    switch signal {
    case .reply: Palette.info
    case .input: Palette.rosterInput
    case .approval: Palette.rosterApproval
    case .failure: Palette.destructive
    }
  }

  static func label(_ signal: RosterSignal) -> String {
    switch signal {
    case .reply: Copy.signalReply
    case .input: Copy.signalInput
    case .approval: Copy.signalApproval
    case .failure: Copy.signalFailure
    }
  }
}

enum RosterTime {
  static func label(_ date: Date, now: Date = .now, timeZone: TimeZone? = nil, locale: Locale = .autoupdatingCurrent) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone ?? .autoupdatingCurrent
    calendar.locale = locale
    let start = calendar.startOfDay(for: date), today = calendar.startOfDay(for: now)
    let days = calendar.dateComponents([.day], from: start, to: today).day ?? 0
    let style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
    switch days {
    case 0: return date.formatted(style.hour().minute())
    case 1: return Copy.yesterday
    case 2..<7: return date.formatted(style.weekday(.abbreviated))
    default:
      let day = style.month(.abbreviated).day()
      return date.formatted(calendar.isDate(date, equalTo: now, toGranularity: .year) ? day : day.year(.twoDigits))
    }
  }
}

struct RosterFace: View {
  let bot: RosterBot
  let size: CGFloat
  var voice: VoicePose? = nil

  var body: some View {
    BotFace(spec: spec, size: size, activity: ActivityState(server: bot.activity?.state), seed: bot.id, voice: voice)
      .accessibilityHidden(true)
  }

  private var spec: FaceSpec { Self.spec(for: bot) }

  static func spec(for bot: RosterBot) -> FaceSpec {
    if let face = bot.face, let body = BodyID(rawValue: face.body), let color = ColorID(rawValue: face.color) {
      return FaceSpec(body: body, color: color, eyes: EyeStyle(rawValue: face.eyes) ?? .pill, eyeScale: face.eyeScale)
    }
    return FaceSeed.face(for: bot.id)
  }
}

struct RosterHold: Equatable {
  struct Row: Equatable { let id: String; let pinned: Bool }
  let rows: [Row]

  init(_ bots: [RosterBot]) { rows = bots.map { Row(id: $0.id, pinned: $0.roster?.pinned == true) } }

  static func arrange(_ bots: [RosterBot], holding hold: RosterHold?) -> [(bot: RosterBot, pinned: Bool)] {
    guard let hold else { return bots.map { ($0, $0.roster?.pinned == true) } }
    let current = Dictionary(bots.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let held = Set(hold.rows.map(\.id))
    return hold.rows.compactMap { row in current[row.id].map { ($0, row.pinned) } }
      + bots.filter { !held.contains($0.id) }.map { ($0, $0.roster?.pinned == true) }
  }
}

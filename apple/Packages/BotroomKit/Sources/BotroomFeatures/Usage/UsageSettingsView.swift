import BotroomCore
import BotroomDesign
import SwiftUI

struct UsageSettingsView: View {
  let room: RoomStore
  @State private var editor: UsageEditor?
  @State private var edited: UsageTarget?

  private var settings: UsageStore { room.usage }
  private var bots: [RosterBot] { room.bots }
  private var chatIds: [String: String] { room.chatIds }
  private var address: BotroomAddress { room.profile.address }

  var body: some View {
    Form {
      Section { UsageMonthBar(settings: settings) }
      if let problem = pageProblem { Section { UsageProblem(message: problem, settings: settings) } }
      if let book = settings.book {
        Group {
          if book.report.isEmpty { UsageNothing(report: book.report) } else { UsageGlance(report: book.report) }
          UsageBudgets(book: book, settings: settings, room: room, editor: $editor)
          if !book.report.isEmpty {
            UsageDayByDay(report: book.report)
            UsageByBot(book: book, bots: bots, chatIds: chatIds, address: address)
            UsageByJob(book: book)
            UsageTopRuns(book: book, bots: bots, address: address)
          }
        }
        .opacity(settings.isPlaceholder ? 0.6 : 1)
      } else if settings.error == nil {
        Section { Text("Loading usage").foregroundStyle(.secondary) }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Usage & limits")
    .task { await settings.watch() }
    .sheet(item: $editor, onDismiss: { if let edited { settings.abandon(edited) } }) { editor in
      UsageEditorSheet(editor: editor, settings: settings).onAppear { edited = editor.target }
    }
    .onChange(of: settings.settledLate) { _, change in
      guard change != nil else { return }
      settings.acknowledgeSettled()
      editor = nil
    }
  }

  private var pageProblem: String? {
    guard let error = settings.error, settings.errorTarget == nil || settings.book == nil else { return nil }
    if settings.book == nil { return "Couldn’t load usage. \(error)" }
    return settings.isPlaceholder ? "Couldn’t load \(settings.shownMonth.map { UsageWords.month($0) } ?? "that month"). \(error)" : error
  }
}

struct UsageProblem: View {
  let message: String
  let settings: UsageStore

  var body: some View {
    Text(message).foregroundStyle(Palette.destructive).accessibilityIdentifier("settings.usage.problem")
    Button(settings.book == nil ? "Try again" : "Check again") { Task { await settings.refresh() } }
      .disabled(settings.busy)
      .accessibilityIdentifier("settings.usage.retry")
  }
}

private struct UsageMonthBar: View {
  let settings: UsageStore

  #if os(macOS)
  private static let control: CGFloat = 28
  #else
  private static let control: CGFloat = 44
  #endif

  var body: some View {
    HStack(spacing: 4) {
      arrow("Previous month", "chevron.left", enabled: settings.canGoBack, by: -1)
      Text(settings.shownMonth.map { UsageWords.month($0) } ?? "This month")
        .font(Typography.name).monospacedDigit()
        .multilineTextAlignment(.center)
        .lineLimit(1)
        .minimumScaleFactor(0.4)
        .frame(maxWidth: .infinity)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("settings.usage.month")
      arrow("Next month", "chevron.right", enabled: settings.canGoForward, by: 1)
    }
    if !settings.isThisMonth {
      Button("This month") { Task { await settings.showThisMonth() } }
        .accessibilityIdentifier("settings.usage.thisMonth")
    }
  }

  private func arrow(_ label: String, _ symbol: String, enabled: Bool, by offset: Int) -> some View {
    Button { Task { await settings.go(by: offset) } } label: {
      Image(systemName: symbol).frame(minWidth: Self.control, minHeight: Self.control).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .foregroundStyle(enabled ? Palette.foreground : Palette.muted.opacity(0.4))
    .disabled(!enabled)
    .help(label)
    .accessibilityLabel(label)
    .accessibilityIdentifier("settings.usage.\(offset < 0 ? "previous" : "next")")
  }
}

private struct UsageNothing: View {
  let report: UsageReport

  var body: some View {
    Section {
      VStack(spacing: 8) {
        Image(systemName: "chart.bar").imageScale(.large).foregroundStyle(Palette.muted).accessibilityHidden(true)
        Text(report.isCurrent ? "No costs yet this month" : "No costs in \(UsageWords.month(report.month))").font(Typography.name)
        Text("Conversations, dreaming, coding agents and computer time show here as they happen, priced or counted against your subscriptions.")
          .font(.footnote).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
      }
      .frame(maxWidth: .infinity)
      .padding(.vertical, 20)
      .accessibilityElement(children: .combine)
    } footer: {
      UsageWorkspaceLine(report: report)
    }
  }
}

struct UsageWorkspaceLine: View {
  let report: UsageReport

  var body: some View {
    if let total = report.workspace, total.events + total.moneyMicros != 0 {
      let when = report.isCurrent ? " this month" : " in \(UsageWords.month(report.month, year: false))"
      ModelsFootnote(lines: [.init(text: "Everyone in the workspace\(when): \(UsageWords.money(total.moneyMicros)) · \(UsageWords.tokens(total.tokens)) tokens · \(UsageWords.duration(total.computerSeconds)) of computer time.")])
    }
  }
}

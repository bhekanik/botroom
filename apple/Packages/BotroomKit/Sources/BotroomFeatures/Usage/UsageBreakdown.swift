import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct UsageByBot: View {
  let book: UsageBook
  let bots: [RosterBot]
  let chatIds: [String: String]
  let address: BotroomAddress
  @State private var all = false
  private static let top = 10

  var body: some View {
    let lines = book.botLines
    if !lines.isEmpty {
      Section("By bot") {
        ForEach(all ? lines : Array(lines.prefix(Self.top))) { line in
          let name = line.botId.flatMap { book.names.bots[$0] }
          if let botId = line.botId, let url = WebPanel.url(address, botId: botId, chatId: chatIds[botId], panel: "details") {
            Link(destination: url) { row(line, name: name ?? "", opens: true) }
              .foregroundStyle(Palette.foreground)
              .accessibilityHint("Opens \(name ?? "")’s details on the web")
          } else {
            row(line, name: name ?? "Removed bots", opens: false)
          }
        }
        if lines.count > Self.top { UsageShowAll(all: $all, total: lines.count) }
      }
    }
  }

  private func row(_ line: UsageBotLine, name: String, opens: Bool) -> some View {
    let detail = [line.removed > 0 ? "\(line.removed) removed \(line.removed == 1 ? "bot" : "bots")" : nil,
                  line.seconds > 0 ? UsageWords.duration(line.seconds) : nil,
                  book.modelName(line.model)].compactMap { $0 }.joined(separator: " · ")
    return HStack(spacing: 12) {
      UsageFace(bot: bots.first { $0.id == line.botId }, size: 32)
      VStack(alignment: .leading, spacing: 4) {
        UsageHeadline(title: name) {
          Text(line.amountMicros > 0 ? UsageWords.money(line.amountMicros) : "—")
            .accessibilityLabel(line.amountMicros > 0 ? UsageWords.money(line.amountMicros) : "No cost")
          Text(line.tokens > 0 ? "\(UsageWords.tokens(line.tokens)) tokens" : "—").foregroundStyle(Palette.muted)
            .accessibilityLabel(line.tokens > 0 ? "\(UsageWords.tokens(line.tokens)) tokens" : "No tokens")
        }
        UsageShareBar(share: line.share)
        if !detail.isEmpty { Text(detail).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
      }
      OpensWeb().opacity(opens ? 1 : 0)
    }
    .padding(.vertical, 2)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("settings.usage.bot.\(line.id)")
  }
}

struct UsageByJob: View {
  let book: UsageBook

  var body: some View {
    let lines = book.jobLines
    if !lines.isEmpty {
      Section("By job") {
        ForEach(lines, id: \.job.id) { line in
          let detail = UsageWords.jobDetail(line.job, plans: book.report.plans)
          VStack(alignment: .leading, spacing: 4) {
            UsageHeadline(title: UsageWords.job(line.job.job)) {
              Text(UsageWords.headline(amountMicros: line.job.amountMicros, tokens: line.job.tokens, seconds: line.job.seconds))
            }
            UsageShareBar(share: line.share)
            if !detail.isEmpty { Text(detail).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
          }
          .padding(.vertical, 2)
          .accessibilityElement(children: .combine)
        }
      }
    }
  }
}

struct UsageTopRuns: View {
  let book: UsageBook
  let bots: [RosterBot]
  let address: BotroomAddress
  @State private var all = false
  private static let top = 5

  var body: some View {
    let runs = Array(book.report.topRuns.enumerated())
    if !runs.isEmpty {
      Section("Most expensive runs") {
        ForEach(all ? runs : Array(runs.prefix(Self.top)), id: \.offset) { _, run in
          if let url = destination(run) {
            Link(destination: url) { row(run, opens: true) }
              .foregroundStyle(Palette.foreground)
              .accessibilityHint("Opens Botroom on the web")
          } else {
            row(run, opens: false)
          }
        }
        if runs.count > Self.top { UsageShowAll(all: $all, total: runs.count) }
      }
    }
  }

  private func destination(_ run: UsageReport.Run) -> URL? {
    guard let chat = book.chat(run) else { return nil }
    var parts = URLComponents(string: MessageLink.url(address, botId: chat.botId, chatId: chat.chatId, receivedId: nil))
    if let runId = run.runId { parts?.queryItems = [URLQueryItem(name: "card", value: "cost-\(runId)")] }
    return parts?.url
  }

  private func row(_ run: UsageReport.Run, opens: Bool) -> some View {
    let meta = [UsageWords.job(run.kind), book.modelName(run.model),
                run.amountMicros > 0 && run.tokens > 0 ? "\(UsageWords.tokens(run.tokens)) tokens" : nil].compactMap { $0 }.joined(separator: " · ")
    return HStack(spacing: 12) {
      UsageFace(bot: bots.first { $0.id == run.botId }, size: 28)
      VStack(alignment: .leading, spacing: 2) {
        UsageHeadline(title: book.botName(run) ?? "Removed bot") {
          Text(UsageWords.headline(amountMicros: run.amountMicros, tokens: run.tokens))
        }
        Text("\(UsageWords.runTime(run.at, timezone: book.report.timezone)) · \(meta)").font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      OpensWeb().opacity(opens ? 1 : 0)
    }
    .padding(.vertical, 2)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }
}

private struct UsageHeadline<Numbers: View>: View {
  let title: String
  @ViewBuilder let numbers: Numbers

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Text(title).lineLimit(1)
        Spacer(minLength: 8)
        numbers.font(.subheadline).monospacedDigit().lineLimit(1).fixedSize()
      }
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
        HStack(alignment: .firstTextBaseline, spacing: 10) { numbers.lineLimit(1).fixedSize() }.font(.subheadline).monospacedDigit()
      }
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
        numbers.font(.subheadline).monospacedDigit()
      }
    }
  }
}

private struct UsageShareBar: View {
  let share: Double

  var body: some View {
    GeometryReader { box in
      Capsule().fill(Palette.foreground.opacity(0.08))
        .overlay(alignment: .leading) { Capsule().fill(Palette.foreground.opacity(0.45)).frame(width: box.size.width * (share > 0 ? max(0.02, min(1, share)) : 0)) }
    }
    .frame(height: 4)
    .accessibilityHidden(true)
  }
}

private struct UsageFace: View {
  let bot: RosterBot?
  let size: CGFloat

  var body: some View {
    Group {
      if let bot { RosterFace(bot: bot, size: size) } else { Circle().fill(Palette.foreground.opacity(0.1)).frame(width: size - 4, height: size - 4) }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

private struct UsageShowAll: View {
  @Binding var all: Bool
  let total: Int

  var body: some View {
    Button(all ? "Show fewer" : "Show all \(total)") { all.toggle() }
      .frame(maxWidth: .infinity)
      .foregroundStyle(Palette.muted)
  }
}

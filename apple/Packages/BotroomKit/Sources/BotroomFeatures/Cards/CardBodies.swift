import BotroomCore
import BotroomDesign
import SwiftUI

struct BodyBox<Content: View>: View {
  @ViewBuilder var content: () -> Content

  var body: some View {
    content()
      .padding(12)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border, lineWidth: 1))
  }
}

struct SendBodyView: View {
  let send: SendAsk

  var body: some View {
    BodyBox {
      VStack(alignment: .leading, spacing: 10) {
        VStack(alignment: .leading, spacing: 4) {
          line("To", send.to.joined(separator: ", "))
          if !send.cc.isEmpty { line("Cc", send.cc.joined(separator: ", ")) }
          if !send.bcc.isEmpty { line("Bcc", send.bcc.joined(separator: ", ")) }
          line("From", send.from)
          line("Subject", send.subject)
        }
        Divider().overlay(Palette.border)
        MeasuredScroll {
          Text(send.body).font(Typography.meta).foregroundStyle(Palette.foreground).lineSpacing(3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
        }
        .accessibilityIdentifier("card.message")
      }
    }
  }

  private func line(_ name: String, _ value: String) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(name).font(Typography.caption).foregroundStyle(Palette.muted).frame(width: 52, alignment: .leading)
      Text(value).font(Typography.meta).foregroundStyle(Palette.foreground).textSelection(.enabled)
    }
  }
}

struct CommandBodyView: View {
  let command: String
  let folder: String?

  var body: some View {
    BodyBox {
      VStack(alignment: .leading, spacing: 8) {
        if let folder { Text("In \(folder)").font(Typography.caption).foregroundStyle(Palette.muted) }
        MeasuredScroll {
          Text(command).font(Typography.mono).foregroundStyle(Palette.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
        }
        .accessibilityIdentifier("card.command")
      }
    }
  }
}

struct ReasonView: View {
  let reason: String
  let flagged: [String]

  var body: some View {
    if !reason.isEmpty || !flagged.isEmpty {
      VStack(alignment: .leading, spacing: 4) {
        Text("Why it stopped").font(Typography.caption).foregroundStyle(Palette.muted)
        if flagged.isEmpty {
          Text(reason).font(Typography.meta).foregroundStyle(Palette.foreground)
        } else {
          ForEach(Array(flagged.prefix(4).enumerated()), id: \.offset) { _, item in
            Text("• \(item)").font(Typography.meta).foregroundStyle(Palette.foreground)
          }
          if flagged.count > 4 { Text("and \(flagged.count - 4) more").font(Typography.meta).foregroundStyle(Palette.muted) }
        }
      }
    }
  }
}

struct RecordLineView: View {
  let record: CardRecordLine
  var busy = false
  var undoing = false
  var busyGoal: GoalAct? = nil
  var address: BotroomAddress? = nil
  var botId: String? = nil
  var act: ((GoalAct) -> Void)? = nil
  var undo: (() -> Void)? = nil
  var openPanel: ((CardRecordLine.PanelLink) -> Void)? = nil
  @Environment(\.openURL) private var openURL

  private var symbol: String {
    switch record.symbol {
    case .granted: "checkmark"
    case .denied: "xmark"
    case .timedOut: "clock"
    }
  }

  private var text: AttributedString {
    var line = AttributedString(record.text)
    func append(_ words: String, _ url: URL) {
      var action = AttributedString(words)
      action.link = url
      action.underlineStyle = .single
      action.foregroundColor = Palette.foreground
      line += AttributedString(" · ") + action
    }
    if let settings = record.settings, let address { append(record.manage, address.url("/?settings=\(settings)")) }
    if let panel = record.panel {
      if openPanel != nil {
        append(panel.label, Self.panelURL)
      } else if let address, let url = panel.url(at: address, fallbackBotId: botId) {
        append(panel.label, url)
      }
    }
    if record.hasUndo, undo != nil {
      if undoing {
        line += AttributedString(" · Undoing…")
      } else {
        append("Undo", Self.undoURL)
      }
    }
    return line
  }

  static let undoURL = URL(string: "botroom-card:undo")!
  static let panelURL = URL(string: "botroom-card:panel")!
  static func words(_ act: GoalAct, busy: GoalAct? = nil) -> String {
    if act == .stop { return busy == .stop ? "Stopping…" : "Stop" }
    return busy == .raise ? "Saving…" : "Allow $5 more"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      line
      if let act, !record.goalActs.isEmpty {
        HStack(spacing: 20) {
          ForEach(record.goalActs, id: \.self) { goalAct in
            Button { act(goalAct) } label: {
              Text(Self.words(goalAct, busy: busyGoal)).font(Typography.meta).foregroundStyle(Palette.foreground).underline()
                .frame(minHeight: CardLayout.isPhone ? 44 : 24).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityIdentifier("card.goal.\(goalAct.rawValue)")
          }
        }
        .padding(.leading, 20)
        .opacity(busy ? 0.6 : 1)
      }
    }
  }

  private var line: some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Image(systemName: symbol).font(.system(size: 12, weight: .medium)).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(text)
          .environment(\.openURL, OpenURLAction { url in
            if url == Self.undoURL {
              if !busy { undo?() }
              return .handled
            }
            if url == Self.panelURL {
              if let panel = record.panel { openPanel?(panel) }
              return .handled
            }
            openURL(url)
            return .handled
          })
        if let detail = record.detail { Text(detail).font(Typography.caption) }
        if let next = record.next { Text(next).font(Typography.caption) }
        if let sheet = record.sheet {
          Link(destination: sheet) {
            Text("Open the sheet").font(Typography.caption).foregroundStyle(Palette.foreground).underline()
              .frame(minHeight: CardLayout.isPhone ? 36 : 24, alignment: .leading).contentShape(Rectangle())
          }
          .accessibilityIdentifier("card.openSheet")
        }
      }
    }
    .font(Typography.meta).foregroundStyle(Palette.muted)
    .opacity(busy ? 0.6 : 1)
    .frame(maxWidth: .infinity, alignment: .leading)
    .frame(minHeight: CardLayout.isPhone ? 44 : 28, alignment: .leading)
    .accessibilityElement(children: record.sheet == nil ? .combine : .contain)
    .accessibilityAction(named: "Undo") { if record.hasUndo, !busy { undo?() } }
    .accessibilityIdentifier("card.record")
  }
}

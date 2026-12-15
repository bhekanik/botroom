import BotroomCore
import BotroomDesign
import SwiftUI

enum SetupWords {
  static let reviewTitle = "Save this job brief?"
  static let optional = "Optional. You can just chat instead."
  static let skipSetup = "Skip setup"
  static let about = "About this setup"
  static let newer = "A newer job brief exists. Your answers are kept and can’t overwrite it."
  static let empty = "Choose a suggestion or write an answer."

  static func eyebrow(_ ask: SetupAsk, bot: String) -> String { ask.question == nil ? "Set up \(bot) · Review" : bot }
  static func finish(_ bot: String, available: Bool = false) -> String {
    available ? "Guide \(bot)’s role" : "Finish setting up \(bot)"
  }
  static func rowHelp(_ ask: SetupAsk) -> String {
    ask.isPaused ? "Setup is paused" : "Optional quick questions about its job"
  }
}

struct SetupExactText: View {
  let text: String

  var body: some View {
    BodyBox {
      MeasuredScroll {
        Text(text).font(Typography.mono).foregroundStyle(Palette.muted)
          .frame(maxWidth: .infinity, alignment: .leading)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }
    }
  }
}

struct SetupBodyView: View {
  let ask: SetupAsk
  let chatId: String
  @Binding var entry: String
  let busy: Bool
  let held: Bool
  let save: () -> Void
  let skipSetup: () -> Void

  var body: some View {
    if let question = ask.question {
      VStack(alignment: .leading, spacing: 10) {
        if !question.options.isEmpty { AnswerSuggestions(options: question.options, entry: $entry).disabled(busy) }
        AnswerField(question: question.text, placeholder: question.options.isEmpty ? "Your answer" : "Or write your own answer", entry: $entry, save: save)
          .disabled(busy)
        skipLine
        CardDisclosure(label: SetupWords.about) {
          VStack(alignment: .leading, spacing: 8) {
            if ask.introChatId == chatId, !ask.introduction.isEmpty {
              Text(ask.introduction).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
            }
            SetupExactText(text: ask.brief)
          }
        }
      }
    } else {
      VStack(alignment: .leading, spacing: 10) {
        SetupExactText(text: ask.brief).accessibilityIdentifier("card.setup.brief")
        if ask.conflict {
          VStack(alignment: .leading, spacing: 8) {
            Text(SetupWords.newer).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("card.setup.newer")
            SetupExactText(text: ask.currentResponsibility)
          }
          .accessibilityElement(children: .contain)
        }
      }
    }
  }

  private var skipLine: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 4) {
        Text(SetupWords.optional).foregroundStyle(Palette.foreground)
        skipButton
      }
      VStack(alignment: .leading, spacing: 2) {
        Text(SetupWords.optional).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
        skipButton
      }
    }
    .font(Typography.caption)
  }

  private var skipButton: some View {
    Button(SetupWords.skipSetup, action: skipSetup)
      .buttonStyle(.plain).foregroundStyle(Palette.muted).underline()
      .frame(minHeight: CardLayout.isPhone ? 36 : 20, alignment: .leading)
      .contentShape(Rectangle())
      .opacity(busy || held ? 0.5 : 1)
      .disabled(busy || held)
      .accessibilityIdentifier("card.setup.skip")
  }
}

struct SetupButtons: View {
  let ask: SetupAsk
  let activity: CardActivity
  let held: Bool
  let save: () -> Void
  let respond: (CardAnswer) -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    if ask.question != nil {
      let back = ask.step > 0 ? button("Back", .secondary, .back, "card.setup.back") { respond(.setup(.back)) } : nil
      let skip = button("Skip question", .secondary, .skip, "card.setup.skipQuestion") { respond(.setup(.skip)) }
      let next = button("Continue", .primary, .answer(""), "card.setup.continue", save)
      if CardLayout.isPhone {
        VStack(spacing: 8) {
          next
          if let back, !typeSize.isAccessibilitySize {
            HStack(spacing: 8) { back; skip }
          } else {
            if let back { back }
            skip
          }
        }
      } else {
        HStack(spacing: 8) { Spacer(); if let back { back }; skip; next }
      }
    } else {
      let start = button("Start without saving", .quiet, .pause, "card.setup.startWithoutSaving") { respond(.setup(.pause)) }
      let back = button("Back", .secondary, .back, "card.setup.back") { respond(.setup(.back)) }
      let keep = ask.conflict
        ? button("Keep newer brief and combine", .primary, .reconcile, "card.setup.combine") { respond(.setup(.reconcile)) }
        : button("Save & start", .primary, .save, "card.setup.save") { respond(.setup(.save)) }
      if CardLayout.isPhone {
        VStack(spacing: 8) { keep; back; start }
      } else {
        HStack(spacing: 8) { start; Spacer(); back; keep }
      }
    }
  }

  private func button(_ label: String, _ kind: CardButton.Kind, _ step: SetupStep, _ identifier: String, _ action: @escaping () -> Void) -> CardButton {
    CardButton(label: label, kind: kind, dimmed: dim(step), identifier: identifier, action: action)
  }

  private func dim(_ step: SetupStep) -> Double {
    if held || activity.notice == .unknown { return 0.4 }
    switch activity.busy {
    case nil: return 1
    case .answering(.setup(let busy)) where busy.action == step.action: return 0.6
    default: return 0.4
    }
  }
}

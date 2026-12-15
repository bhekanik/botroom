import BotroomCore
import BotroomDesign
import SwiftUI

struct QuestionBodyView: View {
  let question: QuestionAsk.Question?
  @Binding var entry: String
  let busy: Bool
  let save: () -> Void

  private var options: [String] { question?.options ?? [] }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(options.isEmpty ? "Enter your answer below." : "Choose a suggestion or enter your own answer below.")
        .font(Typography.meta).foregroundStyle(Palette.muted)
      if !options.isEmpty { AnswerSuggestions(options: options, entry: $entry) }
      AnswerField(question: question?.text ?? "", placeholder: options.isEmpty ? "Your answer" : "Or write your own answer", entry: $entry, save: save)
      Text("Your answer doesn’t change permissions.").font(Typography.caption).foregroundStyle(Palette.muted)
    }
    .disabled(busy)
  }
}

struct AnswerSuggestions: View {
  let options: [String]
  @Binding var entry: String

  var body: some View {
    VStack(spacing: 0) {
      ForEach(Array(options.enumerated()), id: \.offset) { index, option in
        if index > 0 { Divider().overlay(Palette.border) }
        Button { entry = QuestionAsk.limited(option) } label: {
          HStack(alignment: .firstTextBaseline, spacing: 10) {
            ZStack(alignment: .leading) {
              Text(options.count > 26 ? String(options.count) : "W").hidden()
              Text(letter(index))
            }
            .font(Typography.caption).monospacedDigit().foregroundStyle(Palette.muted)
            .fixedSize().frame(minWidth: 16, alignment: .leading)
            Text(option).font(Typography.meta).foregroundStyle(Palette.foreground).frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "checkmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(Palette.foreground)
              .opacity(entry == option ? 1 : 0).accessibilityHidden(true)
          }
          .padding(.horizontal, 12).padding(.vertical, 10)
          .frame(minHeight: CardLayout.isPhone ? 44 : 32)
          .background(entry == option ? Palette.accent : .clear)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(option)
        .accessibilityAddTraits(entry == option ? .isSelected : [])
        .accessibilityIdentifier("card.option.\(letter(index))")
      }
    }
    .background(Palette.background)
    .clipShape(RoundedRectangle(cornerRadius: 10))
    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border, lineWidth: 1))
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Suggested answers")
  }

  private func letter(_ index: Int) -> String { index < 26 ? String(UnicodeScalar(UInt8(65 + index))) : "\(index + 1)" }
}

struct AnswerField: View {
  let question: String
  let placeholder: String
  @Binding var entry: String
  let save: () -> Void

  var body: some View {
    TextField("", text: $entry, prompt: Text(placeholder).foregroundStyle(Palette.muted), axis: .vertical)
      .textFieldStyle(.plain).font(Typography.meta).foregroundStyle(Palette.foreground).lineLimit(2...8)
      .padding(10)
      .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.input, lineWidth: 1))
      .onChange(of: entry) { _, value in
        let limited = QuestionAsk.limited(value)
        if limited != value { entry = limited }
      }
      .accessibilityLabel("\(question) Your answer")
      .accessibilityIdentifier("card.answer")
      #if os(macOS)
      .onKeyPress(keys: [.return], phases: .down) { press in
        let editor = NSApp.keyWindow?.firstResponder as? NSTextView
        switch ReturnKey.effect(composing: editor?.hasMarkedText() == true, command: press.modifiers.contains(.command)) {
        case .leave: return .ignored
        case .save: save()
        case .newLine:
          guard let editor else { return .ignored }
          editor.insertNewlineIgnoringFieldEditor(nil)
        }
        return .handled
      }
      #endif
  }
}

enum ReturnKey {
  enum Effect: Equatable { case leave, save, newLine }

  static func effect(composing: Bool, command: Bool) -> Effect {
    if composing { return .leave }
    return command ? .save : .newLine
  }
}

struct TimezoneBodyView: View {
  let ask: TimezoneAsk
  @Binding var choice: String
  let busy: Bool
  @State private var choosing = false
  private let device = TimeZone.current.identifier

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let reminder = ask.reminder {
        Text("\(reminder.prompt) · Daily at \(reminder.time)").font(Typography.meta).foregroundStyle(Palette.foreground)
      }
      Text(ask.effect).font(Typography.meta).foregroundStyle(Palette.muted)
      Button { choosing = true } label: {
        HStack(spacing: 8) {
          if choice.isEmpty {
            Text("Choose a timezone…").font(Typography.meta).foregroundStyle(Palette.muted)
          } else {
            VStack(alignment: .leading, spacing: 2) {
              Text(TimezoneOption(id: choice).place).font(Typography.meta).foregroundStyle(Palette.foreground)
              Text(choice.replacingOccurrences(of: "_", with: " ")).font(Typography.caption).foregroundStyle(Palette.muted)
            }
          }
          Spacer(minLength: 8)
          Image(systemName: "chevron.up.chevron.down").font(.system(size: 11, weight: .medium)).foregroundStyle(Palette.muted).accessibilityHidden(true)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(minHeight: CardLayout.isPhone ? 44 : 32)
        .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.input, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 10))
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Workspace timezone")
      .accessibilityValue(choice.isEmpty ? "Choose a timezone…" : label(choice))
      .accessibilityIdentifier("card.timezone")
      #if os(iOS)
      .sheet(isPresented: $choosing) { TimezoneChooser(choice: $choice, options: options).presentationDragIndicator(.visible) }
      #else
      .popover(isPresented: $choosing, arrowEdge: .bottom) { TimezoneChooser(choice: $choice, options: options).frame(width: 320, height: 360) }
      #endif
      if choice != device {
        Button { choice = device } label: {
          Text("Use this device’s (\(device))").font(Typography.meta).foregroundStyle(Palette.foreground).underline()
            .frame(minHeight: CardLayout.isPhone ? 36 : 24, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityIdentifier("card.timezone.device")
      }
      Text(ask.continuation).font(Typography.caption).foregroundStyle(Palette.muted)
    }
    .disabled(busy)
  }

  private var options: [TimezoneOption] { TimezoneOption.all(including: ask.current, ask.suggested, device: device) }

  private func label(_ zone: String) -> String {
    zone == "UTC" ? "UTC — Coordinated Universal Time" : "\(TimezoneOption(id: zone).place) — \(zone.replacingOccurrences(of: "_", with: " "))"
  }
}

struct SettingChangeBodyView: View {
  let ask: SettingChangeAsk
  let bot: String

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !ask.reason.isEmpty {
        Text(ask.reason).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
      }
      Text(ask.isOpenOnly
           ? "Only you can change this in Settings. \(bot) cannot connect or change it itself."
           : "Only you can apply this. \(bot) cannot make this change itself.")
        .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      if let warning = ask.warning {
        Text(warning).font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      if !ask.isSupported {
        Text("This version of Botroom can’t apply this setting change. Cancel this card or change it in Settings.")
          .font(Typography.caption).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true)
      }
    }
  }
}

struct TimezoneChooser: View {
  @Binding var choice: String
  let options: [TimezoneOption]
  @State private var search = ""
  @Environment(\.dismiss) private var dismiss

  private var found: [TimezoneOption] { options.filter { $0.matches(search) } }

  var body: some View {
    #if os(iOS)
    NavigationStack {
      list.searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a city or region")
        .navigationTitle("Timezone").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
    }
    #else
    VStack(spacing: 0) {
      TextField("Find a city or region", text: $search).textFieldStyle(.roundedBorder).padding(12)
        .accessibilityIdentifier("card.timezone.search")
      Divider()
      list
    }
    #endif
  }

  private var list: some View {
    List(found) { option in
      Button {
        choice = option.id
        dismiss()
      } label: { TimezoneOptionLabel(option: option, chosen: choice == option.id) }
        .buttonStyle(.plain)
        .accessibilityAddTraits(choice == option.id ? .isSelected : [])
        .accessibilityIdentifier("card.timezone.\(option.id)")
    }
    .overlay { if found.isEmpty { ContentUnavailableView.search(text: search) } }
  }
}

struct ScheduleBodyView: View {
  let ask: ScheduleAsk
  @ScaledMetric private var limit = CardLayout.bodyMaxHeight

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if case .watch(let watch) = ask.spec {
        Text("Watch: \(watch.arrival), \(watch.rhythm).").font(Typography.meta).foregroundStyle(Palette.foreground)
        Text(watch.standingSentence ?? "It opens no new permissions and will ask before sending or changing anything outside.")
          .font(Typography.meta).foregroundStyle(Palette.muted)
      } else {
        MeasuredScroll(limit: limit) {
          Text(ask.prompt).font(Typography.meta).foregroundStyle(Palette.foreground).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
        }
        Text(ask.timing()).font(Typography.meta).foregroundStyle(Palette.muted)
        if !ask.nextRuns().isEmpty {
          VStack(alignment: .leading, spacing: 2) {
            Text("Next runs").font(Typography.caption).foregroundStyle(Palette.muted)
            ForEach(ask.nextRuns(), id: \.self) { Text($0).font(Typography.meta).foregroundStyle(Palette.muted) }
          }
          .accessibilityElement(children: .combine)
          .accessibilityIdentifier("card.nextRuns")
        }
        if ask.callMe {
          HStack(spacing: 6) {
            Image(systemName: "phone.fill")
              .font(.system(size: 11, weight: .semibold))
              .foregroundStyle(Palette.foreground)
              .accessibilityHidden(true)
            Text("Calls your iPhone with the reply")
              .font(Typography.caption.weight(.medium))
              .foregroundStyle(Palette.foreground)
          }
          .accessibilityIdentifier("card.schedule.callDelivery")
        }
        Text(ask.hasPassed ? "This time has already passed. Ask the bot for a new time."
          : ask.callMe
            ? "Not active until you approve. It uses existing permissions only. Rings your iPhone once the reply is ready."
            : "Not active until you approve. It uses existing permissions only. Results appear in Botroom; no push or email reminder is sent.")
          .font(Typography.caption).foregroundStyle(Palette.muted)
      }
    }
  }
}

struct ScheduleChangeBodyView: View {
  let ask: ScheduleChangeAsk
  @ScaledMetric private var limit = CardLayout.bodyMaxHeight

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      MeasuredScroll(limit: limit) {
        VStack(alignment: .leading, spacing: 10) {
          ForEach(ask.changes) { change in
            VStack(alignment: .leading, spacing: 2) {
              Text("\(Text(change.verb).fontWeight(.medium)) · \(change.what)").font(Typography.meta).foregroundStyle(Palette.foreground)
              Text(change.detail(workspaceZone: ask.workspaceZone)).font(Typography.meta).foregroundStyle(Palette.muted)
            }
            .accessibilityElement(children: .combine)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      if let note = ask.note { Text(note).font(Typography.meta).foregroundStyle(Palette.muted) }
      Text(ask.canDecide ? "Nothing changes until you apply. They all apply together, or none do." : "Waiting for the person these schedules run as.")
        .font(Typography.caption).foregroundStyle(Palette.muted)
    }
  }
}

struct RuleBodyView: View {
  let ask: RuleAsk
  let source: URL?

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("“\(ask.text)”").font(Typography.meta).foregroundStyle(Palette.foreground).textSelection(.enabled)
        .accessibilityIdentifier("card.ruleText")
      Text(ask.kindWords).font(Typography.meta).foregroundStyle(Palette.muted)
      if let quote = ask.quote, !quote.isEmpty {
        Text("You said: “\(quote)”").font(Typography.caption).foregroundStyle(Palette.muted)
          .textSelection(.enabled)
          .accessibilityIdentifier("card.ruleQuote")
      }
      if let source {
        Link(destination: source) {
          Text("The overnight memory review proposed it from this message.").font(Typography.caption).underline()
            .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(Palette.foreground)
        .accessibilityIdentifier("card.ruleSource")
      } else {
        Text("The overnight memory review proposed it from a message that is no longer in this conversation.")
          .font(Typography.caption).foregroundStyle(Palette.muted).accessibilityIdentifier("card.ruleSourceGone")
      }
      Text("It does nothing until you keep it.").font(Typography.caption).foregroundStyle(Palette.muted)
    }
    .lineLimit(nil)
    .fixedSize(horizontal: false, vertical: true)
  }
}

import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct SkillBodyView: View {
  let ask: SkillAsk
  @Binding var edit: SkillEdit
  let busy: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Nothing is saved or active until you approve. You can change anything first. Bots read a skill as guidance and it can’t give them tools or permissions.")
        .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      if let before = ask.before { SkillDiffView(diff: SkillDiff(before: before, after: edit)) }
      if ask.updates {
        CardDisclosure(label: "Show the whole skill") { whole }
      } else {
        whole
      }
      if !edit.sameText(as: ask.draft) {
        Text("You edited this. It saves exactly as shown.").font(Typography.meta).foregroundStyle(Palette.muted).accessibilityIdentifier("card.skill.edited")
      }
      if !ask.updates { SkillAudienceView(ask: ask, scope: $edit.scope) }
    }
    .disabled(busy)
  }

  private var whole: some View {
    VStack(alignment: .leading, spacing: 12) {
      SkillTextView(edit: edit)
      if !edit.files.isEmpty { files }
    }
  }

  private var files: some View {
    SkillSection(label: "Support files") {
      ForEach(edit.files, id: \.path) { file in
        Text(file.path).font(Typography.mono).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
      }
    }
  }
}

struct SkillSection<Content: View>: View {
  let label: String
  @ViewBuilder var content: () -> Content

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      content()
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

private struct SkillTextView: View {
  let edit: SkillEdit
  @ScaledMetric private var limit = CardLayout.skillMaxHeight

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      SkillSection(label: "Name") { words(edit.name) }
      SkillSection(label: "When to use it") { words(edit.description) }
      SkillSection(label: "Instructions") {
        BodyBox {
          MeasuredScroll(limit: limit, fades: true) {
            Text(edit.body.trimmingCharacters(in: .newlines)).font(Typography.mono).foregroundStyle(Palette.foreground).lineSpacing(3)
              .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
          }
        }
        .accessibilityIdentifier("card.skill.instructions")
      }
    }
  }

  private func words(_ text: String) -> some View {
    Text(text).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
  }
}

private struct SkillAudienceView: View {
  let ask: SkillAsk
  @Binding var scope: SkillScope
  @State private var choosing = false

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Text("\(Text("For ").foregroundStyle(Palette.muted))\(ask.audience(scope))").font(Typography.meta).foregroundStyle(Palette.foreground)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityIdentifier("card.skill.audience")
        Button(choosing ? "Done" : "Choose bots") { choosing.toggle() }
          .buttonStyle(.plain).font(Typography.meta).foregroundStyle(Palette.foreground).underline()
          .frame(minHeight: CardLayout.isPhone ? 36 : 24).contentShape(Rectangle())
          .accessibilityIdentifier("card.skill.choose")
      }
      if choosing {
        VStack(spacing: 0) {
          row("Every bot", identifier: "every", on: Binding(get: { scope.everyBot }, set: { scope = SkillScope(all: $0) })) { EmptyView() }
          ForEach(ask.bots) { bot in
            Divider().overlay(Palette.border)
            row(bot.name, identifier: bot.id, on: Binding(get: { scope.includes(bot.id) }, set: { scope.bots[bot.id] = $0 })) {
              RosterFace(bot: bot, size: FaceSize.transcript)
            }
          }
        }
        .background(Palette.background)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border, lineWidth: 1))
      }
    }
  }

  private func row(_ name: String, identifier: String, on: Binding<Bool>, @ViewBuilder face: () -> some View) -> some View {
    Toggle(isOn: on) {
      HStack(spacing: 10) {
        face()
        Text(name).font(Typography.meta).foregroundStyle(Palette.foreground)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .toggleStyle(BotroomSwitchToggleStyle())
    .padding(.horizontal, 12)
    .frame(minHeight: CardLayout.isPhone ? 48 : 36)
    .accessibilityLabel(identifier == "every" ? "Every bot" : "Use for \(name)")
    .accessibilityIdentifier("card.skill.bot.\(identifier)")
  }
}

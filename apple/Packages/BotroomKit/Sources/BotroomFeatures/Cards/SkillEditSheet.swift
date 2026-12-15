import BotroomCore
import BotroomDesign
import SwiftUI

struct SkillEditSheet: View {
  @Binding var edit: SkillEdit
  @State private var opened: SkillEdit
  @Environment(\.dismiss) private var dismiss

  init(edit: Binding<SkillEdit>) {
    _edit = edit
    _opened = State(initialValue: edit.wrappedValue)
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          SkillSection(label: "Name") { field("Name", "name", $edit.name) }
          SkillSection(label: "When to use it") { field("When to use it", "description", $edit.description).lineLimit(2...6) }
          SkillSection(label: "Instructions") {
            MessageTextEditor(text: $edit.body, label: "Instructions", identifier: "card.skill.body", font: Typography.mono)
              .autocorrectionDisabled()
              #if os(iOS)
              .textInputAutocapitalization(.never)
              #endif
              .frame(height: 260)
            Text(edit.bodySize).font(Typography.caption).monospacedDigit()
              .foregroundStyle(edit.bodyBytes > SkillEdit.bodyLimit ? Palette.destructive : Palette.muted)
              .frame(maxWidth: .infinity, alignment: .trailing)
          }
          if !edit.files.isEmpty {
            SkillSection(label: "Support files") { ForEach(edit.files, id: \.path, content: row) }
          }
          if let problem = edit.problem {
            Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("card.skill.problem")
          }
        }
        .padding(16)
      }
      .background(Palette.background)
      .navigationTitle("Edit skill")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(Copy.cancel) {
            edit = opened
            dismiss()
          }
          .accessibilityIdentifier("card.skill.cancel")
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }.disabled(edit.problem != nil).accessibilityIdentifier("card.skill.done")
        }
      }
    }
    .interactiveDismissDisabled(edit != opened)
    #if os(macOS)
    .frame(width: 560, height: 600)
    #endif
    .onChange(of: edit.name) { _, value in
      let limited = QuestionAsk.limited(value.replacingOccurrences(of: "\n", with: " "), to: SkillEdit.nameLimit)
      if limited != value { edit.name = limited }
    }
  }

  private func field(_ label: String, _ name: String, _ text: Binding<String>) -> some View {
    TextField(label, text: text, axis: .vertical)
      .textFieldStyle(.plain).font(Typography.body).foregroundStyle(Palette.foreground)
      .padding(12)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, lineWidth: 1))
      .accessibilityLabel(label)
      .accessibilityIdentifier("card.skill.\(name)")
  }

  private func row(_ file: SkillFile) -> some View {
    HStack(spacing: 8) {
      Text(file.path).font(Typography.mono).foregroundStyle(Palette.foreground).frame(maxWidth: .infinity, alignment: .leading)
      Button("Remove") { edit.files.removeAll { $0.path == file.path } }
        .buttonStyle(.plain).font(Typography.meta).foregroundStyle(Palette.muted).underline()
        .frame(minHeight: CardLayout.isPhone ? 44 : 28).contentShape(Rectangle())
        .accessibilityLabel("Remove \(file.path)")
    }
  }
}

import BotroomCore
import BotroomDesign
import SwiftUI

struct BotNameHeader: View {
  let name: String
  let store: BotProfileStore
  @State private var editing = false
  @State private var text = ""
  @State private var opened: BotProfileSnapshot?
  @State private var saving = false
  @FocusState private var focused: Bool

  private var editable: Bool { store.value?.mine == true && store.bot != nil }

  var body: some View {
    if editing { field } else if editable { button } else { title }
  }

  private var title: some View {
    Text(name).font(Typography.title).multilineTextAlignment(.leading).lineLimit(1)
      .accessibilityAddTraits(.isHeader)
      .accessibilityIdentifier("profile.name")
  }

  private var button: some View {
    Button {
      opened = store.value
      text = name
      store.clearProblem(.name)
      editing = true
      focused = true
    } label: {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(name).font(Typography.title).multilineTextAlignment(.leading).lineLimit(1)
        Image(systemName: "pencil").font(.system(size: 12, weight: .medium)).foregroundStyle(Palette.muted)
      }
      .frame(minHeight: 32, alignment: .leading)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .help("Rename \(name)")
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Rename \(name)")
    .accessibilityAddTraits([.isButton, .isHeader])
    .accessibilityIdentifier("profile.rename")
  }

  private var field: some View {
    VStack(spacing: 6) {
      TextField("Bot name", text: $text)
        .font(Typography.title)
        .multilineTextAlignment(.center)
        .textFieldStyle(.plain)
        .padding(.horizontal, 14).frame(minHeight: 44)
        .background(Palette.accent, in: RoundedRectangle(cornerRadius: 12))
        .overlay { if store.problem(for: .name) != nil { RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.destructive) } }
        .focused($focused)
        .disabled(saving)
        .submitLabel(.done)
        .onSubmit(save)
        .onChange(of: text) { _, next in
          if next.count > 80 { text = String(next.prefix(80)) }
          store.clearProblem(.name)
        }
        .onChange(of: focused) { _, now in if !now { lostFocus() } }
        .accessibilityLabel("Bot name")
        .accessibilityIdentifier("profile.nameField")
      #if os(macOS)
        .onExitCommand(perform: cancel)
      #endif
      if let problem = store.problem(for: .name) { ProfileProblemText(problem).multilineTextAlignment(.center) }
      else {
        #if os(macOS)
        Text("Return to save · Esc to cancel").font(Typography.caption).foregroundStyle(Palette.muted)
        #else
        Text("Return saves. Dismiss the keyboard to cancel.").font(Typography.caption).foregroundStyle(Palette.muted)
        #endif
      }
    }
    .frame(maxWidth: 300)
    .onAppear { focused = true }
  }

  private func cancel() {
    editing = false
    store.clearProblem(.name)
  }

  private func lostFocus() {
    Task {
      try? await Task.sleep(for: .milliseconds(150))
      if editing, !focused, !saving, store.problem(for: .name) == nil { cancel() }
    }
  }

  private func save() {
    let next = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let opened, !next.isEmpty, next != opened.bot?.name else { return cancel() }
    saving = true
    Task {
      let outcome = await store.save(.rename(next), opened: opened)
      saving = false
      switch outcome {
      case .refused: focused = true
      case .done, .unchanged, .dropped: editing = false
      }
    }
  }
}

struct MentionsPill: View {
  let store: BotProfileStore
  let open: () -> Void

  var body: some View {
    if let renamed = store.renamed, renamed.editable > 0 {
      HStack(spacing: 4) {
        Text("\(renamed.editable == 1 ? "1 place still says" : "\(renamed.editable) places still say") \(renamed.formerName)")
          .font(Typography.meta).foregroundStyle(Palette.muted).lineLimit(2)
        Button("Update mentions…", action: open)
          .font(Typography.meta)
          .buttonStyle(.plain)
          .foregroundStyle(Palette.primary)
          .padding(.horizontal, 8).frame(minHeight: 36)
          .accessibilityIdentifier("profile.updateMentions")
        Button { store.dismissMentions() } label: {
          Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain).foregroundStyle(Palette.muted)
        .accessibilityLabel("Dismiss")
      }
      .padding(.leading, 14)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 18))
    }
  }
}

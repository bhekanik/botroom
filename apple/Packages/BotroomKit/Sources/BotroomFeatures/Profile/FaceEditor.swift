import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct FaceEditor: View {
  let botId: String
  let name: String
  let store: BotProfileStore
  let opened: BotProfileSnapshot
  let before: FaceSpec
  @Binding var draft: FaceSpec?
  @State private var saving = false

  private var value: Binding<FaceSpec> { Binding { draft ?? before } set: { draft = $0 } }
  private var changed: Bool { value.wrappedValue != before }
  private var seeded: FaceSpec { FaceSeed.face(for: botId) }

  var body: some View {
    #if os(iOS)
    NavigationStack {
      ScrollView {
        VStack(spacing: 24) {
          FacePreview(spec: value.wrappedValue, label: "\(name), preview", cycles: true).padding(.top, 8)
          choices
        }
        .padding(.horizontal, 20).padding(.bottom, 24)
      }
      .background(Palette.background)
      .navigationTitle("Face")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(Copy.cancel) { store.clearProblem(.face); draft = nil }.disabled(saving).accessibilityIdentifier("face.cancel")
        }
        if changed {
          ToolbarItem(placement: .confirmationAction) { save }
        }
      }
    }
    .presentationDetents([.large])
    .interactiveDismissDisabled(saving)
    .onDisappear { if !saving { store.clearProblem(.face) } }
    #else
    VStack(alignment: .leading, spacing: 14) {
      choices
      HStack {
        Spacer()
        Button(Copy.cancel) { store.clearProblem(.face); draft = nil }.disabled(saving).keyboardShortcut(.cancelAction)
        if changed { save.keyboardShortcut(.defaultAction) }
      }
    }
    .padding(16)
    .frame(width: 300)
    .onDisappear { if !saving { store.clearProblem(.face) } }
    #endif
  }

  private var choices: some View {
    VStack(alignment: .leading, spacing: 14) {
      FaceChoices(value: value, seeded: seeded).disabled(saving)
      if let problem = store.problem(for: .face) { ProfileProblemText(problem) }
    }
  }

  private var save: some View {
    Button(saving ? "Saving…" : "Save") {
      let next = value.wrappedValue
      saving = true
      Task {
        let outcome = await store.save(.face(next == seeded ? nil : next.record), opened: opened)
        saving = false
        if outcome == .done || outcome == .unchanged { draft = nil }
      }
    }
    .disabled(saving)
    .accessibilityIdentifier("face.save")
  }
}

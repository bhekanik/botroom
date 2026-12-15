import BotroomCore
import BotroomDesign
import SwiftUI

struct NightlyDreamSheet: View {
  let store: BotDreamStore
  @State private var time: String
  @State private var preview: DreamPreview?
  @State private var working: Work?
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  private enum Work { case preview, confirm, off }

  init(store: BotDreamStore) {
    self.store = store
    _time = State(initialValue: store.value?.nightly?.time ?? "03:00")
  }

  private var nightly: DreamNightly? { store.value?.nightly }
  private var shown: DreamPreview? { preview.flatMap { $0.time == time ? $0 : nil } }

  var body: some View {
    ProfileFormSheet(title: "Nightly dreaming",
                     description: "One private pass each night over new conversation entries. No sharing or outside work. Dream now still works when this is off.",
                     confirm: "Confirm nightly", busy: working == .confirm ? "Saving…" : nil, ready: shown != nil && working == nil, problem: problem,
                     identifier: "dream.confirm", height: 560, run: confirm) {
      VStack(alignment: .leading, spacing: 16) {
        Text(nightly?.now ?? "Now: off").font(Typography.meta).foregroundStyle(Palette.muted).accessibilityIdentifier("dream.now")
        ProfileField(label: "Time", hint: "In the workspace timezone.") {
          ClockPicker(label: "Time", time: $time).accessibilityIdentifier("dream.time")
        }
        if let shown {
          previewBox(shown)
        } else {
          Text("Preview this time to see upcoming runs before confirming.").font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
        HStack(spacing: 16) {
          ProfileAction(working == .preview ? "Previewing…" : "Preview", identifier: "dream.preview", run: runPreview).disabled(working != nil)
          Spacer(minLength: 0)
          if nightly?.enabled == true {
            ProfileAction(working == .off ? "Turning off…" : "Turn off", color: Palette.destructive, identifier: "dream.off", run: turnOff).disabled(working != nil)
          }
        }
      }
    }
    .onChange(of: time) { problem = nil }
    .interactiveDismissDisabled(working != nil)
  }

  private func previewBox(_ preview: DreamPreview) -> some View {
    let lines = preview.lines()
    return VStack(alignment: .leading, spacing: 4) {
      Text(lines[0]).font(Typography.meta.weight(.medium))
      ForEach(Array(lines.dropFirst().enumerated()), id: \.offset) { _, line in Text(line).font(Typography.meta).foregroundStyle(Palette.muted).monospacedDigit() }
      if !preview.limits.isEmpty { Text(preview.limits).font(Typography.caption).foregroundStyle(Palette.muted).padding(.top, 4) }
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.accent.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("dream.previewed")
  }

  private func runPreview() {
    let asked = time
    working = .preview; problem = nil
    Task {
      let reply = await store.preview(asked)
      working = nil
      switch reply {
      case .preview(let made): preview = made
      case .failed(let message): problem = message
      case .dropped: break
      }
    }
  }

  private func confirm() {
    guard let shown else { problem = "Preview this bot’s configuration again."; return }
    working = .confirm; problem = nil
    Task {
      let outcome = await store.configure(shown, time: time)
      working = nil
      switch outcome {
      case .done: dismiss()
      case .refused(let message): preview = nil; problem = message
      case .dropped: break
      }
    }
  }

  private func turnOff() {
    working = .off; problem = nil
    Task {
      let outcome = await store.turnOff()
      working = nil
      switch outcome {
      case .done: dismiss()
      case .refused(let message): problem = message
      case .dropped: break
      }
    }
  }
}

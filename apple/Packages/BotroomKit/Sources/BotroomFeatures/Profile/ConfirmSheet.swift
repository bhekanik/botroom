import BotroomCore
import BotroomDesign
import SwiftUI

struct ConfirmSheet<Extra: View>: View {
  let title: String
  let message: String
  let confirm: String
  var retry: String?
  var cancel = Copy.cancel
  var destructive = true
  let run: () async -> ChangeOutcome
  @ViewBuilder let extra: () -> Extra
  @State private var working = false
  @State private var problem: String?
  @State private var runTask: Task<Void, Never>?
  @State private var commitPulse = 0
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          Text(title).font(Typography.title).fixedSize(horizontal: false, vertical: true)
          Text(message).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          extra().disabled(working)
          if let problem { ProfileProblemText(problem) }
          Button(role: destructive ? .destructive : nil) {
            Haptics.play(destructive ? .stop : .tap)
            commitPulse &+= 1
            go()
          } label: {
            Text(working ? "Working…" : problem == nil ? confirm : retry ?? confirm)
              .font(Typography.body.weight(.medium)).foregroundStyle(destructive ? Palette.destructive : Palette.foreground)
              .frame(maxWidth: .infinity, minHeight: 44)
              .background(destructive ? Palette.destructive.opacity(0.08) : Palette.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
              .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(destructive ? Palette.destructive.opacity(0.35) : Palette.border))
              .impactRing(trigger: commitPulse, color: destructive ? Palette.destructive : Palette.foreground, cornerRadius: 14, hitstopMs: TactileMetrics.hitstopStopMs)
              .contentShape(Rectangle())
          }
          .buttonStyle(TactilePressStyle(scale: 0.97, hoverCornerRadius: 14, hoverOpacity: 0.5))
          .disabled(working)
          .padding(.top, 8)
          .accessibilityIdentifier("confirm.run")
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .background(Palette.background)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(cancel) { dismiss() }.accessibilityIdentifier("confirm.cancel").disabled(working) } }
    }
    .interactiveDismissDisabled(working)
    .onDisappear {
      runTask?.cancel()
      runTask = nil
      working = false
    }
    #if os(macOS)
    .frame(width: 420, height: Extra.self == EmptyView.self ? 260 : 400)
    #else
    .presentationDetents(typeSize.isAccessibilitySize ? [.large] : Extra.self == EmptyView.self ? [.height(330), .large] : [.height(500), .large])
    .presentationBackground(Palette.background)
    #endif
  }

  private func go() {
    guard !working else { return }
    working = true
    problem = nil
    runTask = Task {
      defer {
        working = false
        runTask = nil
      }
      let outcome = await run()
      guard !Task.isCancelled else { return }
      switch outcome {
      case .done:
        Haptics.play(.approve)
        dismiss()
      case .refused(let message):
        Haptics.play(.error)
        problem = message
      case .dropped: break
      }
    }
  }
}

extension ConfirmSheet where Extra == EmptyView {
  init(title: String, message: String, confirm: String, retry: String? = nil, cancel: String = Copy.cancel, destructive: Bool = true, run: @escaping () async -> ChangeOutcome) {
    self.init(title: title, message: message, confirm: confirm, retry: retry, cancel: cancel, destructive: destructive, run: run) { EmptyView() }
  }
}

import BotroomCore
import BotroomDesign
import SwiftUI

struct ConversationComputerBar: View {
  let bot: RosterBot
  let status: BotComputerStatus
  let store: BotComputerStore
  @Binding var hidden: Bool
  let openLive: () -> Void
  let onChanged: () -> Void
  @State private var problem: String?
  @State private var busyAction: BusyAction?

  private enum BusyAction { case takingOver, handingBack, dismissing }

  private var held: Bool { status.controlledBy == "you" || store.value?.cloud?.held != nil }
  private var needsYou: Bool { !held && status.needsYou == true }
  private var isTakingOver: Bool { busyAction == .takingOver || store.work == .takingOver }
  private var isHandingBack: Bool { busyAction == .handingBack || store.work == .handingBack }
  private var isDismissing: Bool { busyAction == .dismissing || store.work == .dismissing }
  private var isBusy: Bool { isTakingOver || isHandingBack || isDismissing }
  private var progressLine: String? {
    if isTakingOver { return "Preparing the browser for takeover…" }
    if isHandingBack { return "Handing control back…" }
    if isDismissing { return "Dismissing prompt…" }
    return nil
  }

  private var heading: String {
    if needsYou { return "\(bot.name) needs you in its browser" }
    if held { return "You have control of \(bot.name)’s browser" }
    if status.state == "starting" { return "\(bot.name) is starting its computer" }
    return "\(bot.name) is using its computer"
  }

  private var detail: String? {
    if needsYou { return status.needsReason ?? "Complete the check or sign-in, then tap Hand back." }
    if held { return "\(bot.name) is paused until you hand control back." }
    return nil
  }

  private var tint: Color {
    if needsYou { return Palette.rosterInput }
    if held { return Palette.info }
    return Palette.muted
  }

  private var surface: Color {
    if needsYou { return Palette.rosterInput.opacity(0.12) }
    if held { return Palette.info.opacity(0.12) }
    return Palette.card
  }

  private var stroke: Color {
    if needsYou { return Palette.rosterInput.opacity(0.4) }
    if held { return Palette.info.opacity(0.4) }
    return Palette.border
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .top, spacing: 10) {
        Image(systemName: needsYou ? "hand.raised.fill" : held ? "circle.fill" : "desktopcomputer")
          .font(.system(size: held ? 9 : 14, weight: .semibold))
          .foregroundStyle(tint)
          .padding(.top, held ? 4 : 2)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(heading)
            .font(Typography.caption.weight(.semibold))
            .foregroundStyle(Palette.foreground)
            .fixedSize(horizontal: false, vertical: true)
          if let detail {
            Text(detail)
              .font(Typography.caption)
              .foregroundStyle(Palette.muted)
              .fixedSize(horizontal: false, vertical: true)
          }
          if let progressLine {
            HStack(spacing: 6) {
              ProgressView().controlSize(.mini)
              Text(progressLine)
                .font(Typography.caption)
                .foregroundStyle(Palette.muted)
            }
            .accessibilityIdentifier("conversation.computer.progress")
          }
          if let problem {
            Text(problem)
              .font(Typography.caption)
              .foregroundStyle(Palette.destructive)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("conversation.computer.problem")
          }
        }
        Spacer(minLength: 4)
        if !needsYou && !held {
          watchButton("Watch live")
          hideButton
        }
      }
      if needsYou || held {
        HStack(spacing: 8) {
          if needsYou {
            takeControlButton
            watchButton("Watch")
            dismissButton
          } else {
            openScreenButton
            handBackButton
          }
          Spacer(minLength: 0)
        }
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .background(surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(stroke))
    .padding(.horizontal, 16)
    .padding(.bottom, 8)
    .frame(maxWidth: ConversationAppearance.width)
    .frame(maxWidth: .infinity)
    .accessibilityIdentifier("conversation.computer.bar")
  }

  private func watchButton(_ label: String) -> some View {
    Button {
      problem = nil
      openLive()
    } label: {
      HStack(spacing: 5) {
        Image(systemName: "play.display").font(.system(size: 12, weight: .semibold)).accessibilityHidden(true)
        Text(label).font(Typography.caption).fixedSize()
      }
    }
    .buttonStyle(GroupButtonStyle(prominent: false))
    .disabled(isBusy)
    .accessibilityIdentifier("conversation.computer.watch")
  }

  private var hideButton: some View {
    Button { hidden = true } label: {
      Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Palette.muted)
        .frame(width: 44, height: 44).contentShape(Rectangle()).padding(-9)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Hide computer banner")
    .accessibilityIdentifier("conversation.computer.hide")
  }

  private var takeControlButton: some View {
    Button {
      takeControl()
    } label: {
      HStack(spacing: 5) {
        if isTakingOver {
          ProgressView().controlSize(.mini).accessibilityHidden(true)
        } else {
          Image(systemName: "hand.raised.fill").font(.system(size: 12, weight: .semibold)).accessibilityHidden(true)
        }
        Text(isTakingOver ? "Taking control…" : "Take control").font(Typography.caption).fixedSize()
      }
    }
    .buttonStyle(GroupButtonStyle(prominent: true))
    .disabled(isBusy)
    .accessibilityIdentifier("conversation.computer.takeControl")
  }

  private var openScreenButton: some View {
    Button {
      problem = nil
      openLive()
    } label: {
      HStack(spacing: 5) {
        Image(systemName: "play.display").font(.system(size: 12, weight: .semibold)).accessibilityHidden(true)
        Text("Open screen").font(Typography.caption).fixedSize()
      }
    }
    .buttonStyle(GroupButtonStyle(prominent: false))
    .disabled(isBusy)
    .accessibilityIdentifier("conversation.computer.openScreen")
  }

  private var handBackButton: some View {
    Button {
      handBack()
    } label: {
      HStack(spacing: 5) {
        if isHandingBack {
          ProgressView().controlSize(.mini).accessibilityHidden(true)
        } else {
          Image(systemName: "arrow.uturn.backward").font(.system(size: 12, weight: .semibold)).accessibilityHidden(true)
        }
        Text(isHandingBack ? "Handing back…" : "Hand back").font(Typography.caption).fixedSize()
      }
    }
    .buttonStyle(GroupButtonStyle(prominent: true))
    .disabled(isBusy)
    .accessibilityIdentifier("conversation.computer.handBack")
  }

  private var dismissButton: some View {
    Button {
      dismissTakeover()
    } label: {
      HStack(spacing: 4) {
        if isDismissing {
          ProgressView().controlSize(.mini).accessibilityHidden(true)
        } else {
          Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).accessibilityHidden(true)
        }
        Text("Dismiss").font(Typography.caption).fixedSize()
      }
    }
    .buttonStyle(GroupButtonStyle(prominent: false))
    .disabled(isBusy)
    .accessibilityIdentifier("conversation.computer.dismiss")
  }

  private func dismissTakeover() {
    guard !isBusy else { return }
    problem = nil
    busyAction = .dismissing
    Task {
      defer { busyAction = nil }
      let outcome = await store.dismissTakeoverActiveBot()
      switch outcome {
      case .done:
        onChanged()
      case .refused(let message):
        Haptics.play(.error)
        problem = message
      case .dropped:
        break
      }
    }
  }

  private func takeControl() {
    guard !isBusy else { return }
    problem = nil
    busyAction = .takingOver
    Task {
      defer { busyAction = nil }
      let outcome = await store.takeOverActiveBot()
      switch outcome {
      case .done:
        Haptics.play(.approve)
        onChanged()
        openLive()
      case .refused(let message):
        Haptics.play(.error)
        problem = message
      case .dropped:
        break
      }
    }
  }

  private func handBack() {
    guard !isBusy else { return }
    problem = nil
    busyAction = .handingBack
    Task {
      defer { busyAction = nil }
      let outcome = await store.handBackActiveBot()
      switch outcome {
      case .done:
        Haptics.play(.approve)
        onChanged()
      case .refused(let message):
        Haptics.play(.error)
        problem = message
      case .dropped:
        break
      }
    }
  }
}

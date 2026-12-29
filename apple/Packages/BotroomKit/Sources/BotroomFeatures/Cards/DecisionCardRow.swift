import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct CardContext {
  let store: DecisionCardStore
  let bot: RosterBot
  let address: BotroomAddress
  let zone: TimeZone
  let chatId: String
  var appleHealth: AppleHealthStore? = nil
  var openAboutYou: (() -> Void)? = nil
  var openSettings: ((SettingsPlace) -> Void)? = nil
  var openPanel: ((CardRecordLine.PanelLink) -> Void)? = nil
}

struct DecisionCardRow: View {
  let context: CardContext
  let id: String
  @State private var arriving = false
  @State private var confirmingSync = false
  @State private var receipt = 0
  @Environment(\.scenePhase) private var scenePhase
  @ReducedMotion private var reduceMotion

  var body: some View {
    let store = context.store
    content(store)
      .healthSharingAlert(isPresented: $confirmingSync) {
        guard let card = store.card(id), case .settingChange(let ask) = card.content, ask.isAppleHealthEnable else { return }
        applyChange(card)
      }
      .impactRing(trigger: receipt, color: Palette.info, cornerRadius: 18, hitstopMs: TactileMetrics.hitstopApproveMs)
      .onChange(of: store.settledHere[id]) { previous, settled in
        guard let cue = Self.feedback(previous: previous, settled: settled, active: scenePhase == .active) else { return }
        receipt &+= 1
        Haptics.play(cue)
      }
  }

  static func feedback(previous: ApprovalAnswer?, settled: ApprovalAnswer?, active: Bool) -> Haptics.Kind? {
    guard active, previous == nil, let settled else { return nil }
    return settled == .allow ? .approve : .stop
  }

  private func applyChange(_ card: DecisionCard) {
    Task {
      await context.store.applySettingChange(card, appleHealth: context.appleHealth) { raw in
        if let place = SettingsPlace(rawValue: raw) { context.openSettings?(place) }
      }
    }
  }

  @ViewBuilder private func content(_ store: DecisionCardStore) -> some View {
    if let card = store.card(id) {
      let activity = store.activity(for: id)
      let busyGoal: GoalAct? = if case .goal(let act) = activity.busy { act } else { nil }
      if card.isPending, store.settledHere[id] == nil {
        DecisionCardView(card: card, bot: context.bot, activity: activity, held: store.held, timeZone: context.zone,
                         address: context.address, botId: context.bot.id, chatId: card.chatId ?? context.chatId,
                         moreAfter: card.source == .setup ? 0 : max(0, store.pending.count - 1), arriving: arriving,
                         answer: { decision, edit in Task { await store.answer(card, decision, edit: edit) } },
                         checkAgain: { Task { await store.checkAgain(card) } },
                         askChange: { note in Task { await store.requestChange(card, note: note) } },
                         entry: store.entry(for: card), keep: { store.keep($0, for: card) },
                         respond: { answer in
                           if answer == .applySettingChange {
                             if case .settingChange(let ask) = card.content, ask.isAppleHealthEnable,
                                context.appleHealth?.supportsDeviceHealthKit == true {
                               confirmingSync = true
                             } else {
                               applyChange(card)
                             }
                           } else {
                             Task { await store.answer(card, answer) }
                           }
                         },
                         saveSecret: { values in Task { await store.answer(card, .saveSecret, secret: values) } },
                         cancelAsk: { store.dismissRevision(card.id) },
                         clearNotice: { store.clearNotice(card.id) })
          .id(card.viewKey)
          .onAppear { arrive(store) }
          #if DEBUG
          .task { await pressForFixture(store, card) }
          #endif
        if card.isReadOnly {
          Button("Dismiss") { store.dismissReadOnly(card) }.buttonStyle(.borderless)
        }
      } else if activity.undone {
        RecordLineView(record: CardRecordLine(text: card.undoneWords(context.bot.name), symbol: .denied, undoCapabilityIds: []))
      } else if let record = card.record(bot: context.bot.name, botId: context.bot.id, zone: context.zone) {
        VStack(alignment: .leading, spacing: 4) {
          RecordLineView(record: record, busy: activity.busy != nil, undoing: activity.busy == .undoing, busyGoal: busyGoal,
                         address: context.address, botId: context.bot.id,
                         act: { act in Task { await store.act(act, on: card) } },
                         undo: { Task { await store.undo(card, bot: context.bot.name, zone: context.zone) } },
                         openPanel: context.openPanel)
          if let notice = activity.notice?.text(for: card) {
            HStack(spacing: 0) {
              Text(notice).font(Typography.caption).foregroundStyle(Palette.destructive).accessibilityIdentifier("card.notice")
              Spacer(minLength: 0)
              DismissCross(identifier: "card.notice.dismiss") { store.clearNotice(card.id) }.disabled(activity.busy != nil)
            }
          }
          if let failedNote = activity.failedRevisionNote {
            revisionRecovery(store: store, card: card, note: failedNote, activity: activity)
          }
          if activity.askSent {
            Text(CardWords.changeRequested(context.bot.name))
              .font(Typography.caption).foregroundStyle(Palette.muted).accessibilityIdentifier("card.askSent")
          }
        }
      } else if let failedNote = activity.failedRevisionNote {
        VStack(alignment: .leading, spacing: 4) {
          if let notice = activity.notice?.text(for: card) { Text(notice).font(Typography.caption).foregroundStyle(Palette.destructive).accessibilityIdentifier("card.notice") }
          revisionRecovery(store: store, card: card, note: failedNote, activity: activity)
        }
      } else if activity.askSent {
        Text(CardWords.changeRequested(context.bot.name))
          .font(Typography.caption).foregroundStyle(Palette.muted).accessibilityIdentifier("card.askSent")
      }
    }
  }

  private func revisionRecovery(store: DecisionCardStore, card: DecisionCard, note: String, activity: CardActivity) -> some View {
    HStack(spacing: 14) {
      Button(activity.busy == .asking ? "Sending…" : "Retry request") {
        Task { await store.requestChange(card, note: note) }
      }
      .buttonStyle(.plain)
      .font(Typography.caption.weight(.medium))
      .foregroundStyle(Palette.primary)
      .frame(minHeight: CardLayout.isPhone ? 36 : 24)
      .disabled(store.held || activity.busy != nil)
      .accessibilityIdentifier("card.revision.retry")
      Button("Dismiss") {
        store.dismissRevision(card.id)
      }
      .buttonStyle(.plain)
      .font(Typography.caption)
      .foregroundStyle(Palette.muted)
      .frame(minHeight: CardLayout.isPhone ? 36 : 24)
      .disabled(activity.busy != nil)
      .accessibilityIdentifier("card.revision.dismiss")
    }
  }

  #if DEBUG
  private func pressForFixture(_ store: DecisionCardStore, _ card: DecisionCard) async {
    guard let value = FixtureOption.value("press"), let decision = ApprovalAnswer(rawValue: value) else { return }
    try? await Task.sleep(for: .milliseconds(1500))
    await store.answer(card, decision)
  }
  #endif

  private func arrive(_ store: DecisionCardStore) {
    guard store.arrivals.contains(id) else { return }
    store.settleArrival(id)
    arriving = true
    #if DEBUG
    if FixtureOption.value("hold-arrival") != nil { return }
    #endif
    Task {
      try? await Task.sleep(for: .milliseconds(240))
      withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) { arriving = false }
    }
  }
}

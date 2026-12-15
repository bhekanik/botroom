import BotroomCore
import SwiftUI

struct AskButtons: View {
  let card: DecisionCard
  let activity: CardActivity
  let held: Bool
  var skill: SkillEdit? = nil
  var goal: GoalChoice? = nil
  var edit: () -> Void = {}
  let save: () -> Void
  let respond: (CardAnswer) -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  private var answeringYes: Bool {
    if case .answering(let answer) = activity.busy { answer.choice == .yes } else { false }
  }

  var body: some View {
    if card.isOwnerOnlyBlocked {
      EmptyView()
    } else {
    switch card.content {
    case .question(let ask):
      layout(yes: button(answeringYes ? "Saving…" : "Save answer", .primary, .yes, "card.saveAnswer", save),
             back: ask.step > 0 ? button("Back", .secondary, .back, "card.back") { respond(.back) } : nil,
             no: button("Cancel question", .quiet, .no, "card.cancelQuestion") { respond(.cancelQuestion) })
    case .timezone(let ask):
      layout(yes: button(answeringYes ? "Saving…" : (ask.reminder == nil ? "Save timezone" : "Save & continue"), .primary, .yes, "card.saveTimezone", save),
             no: button("Cancel", .secondary, .no, "card.cancelTimezone") { respond(.cancelTimezone) })
    case .settingChange(let ask):
      layout(yes: button(answeringYes ? ask.busyLabel : ask.applyLabel, .primary, .yes, "card.applySetting", blocked: !ask.isSupported) { respond(.applySettingChange) },
             no: button("Cancel", .secondary, .no, "card.cancelSetting") { respond(.cancelSettingChange) })
    case .schedule(let ask):
      if ask.hasPassed {
        let dismiss = button("Dismiss", .secondary, .no, "card.dontChange") { respond(.schedule(false)) }
        if CardLayout.isPhone { dismiss } else { HStack(spacing: 8) { Spacer(); dismiss } }
      } else {
        layout(yes: button(answeringYes ? "Saving…" : (ask.spec.isWatch ? "Start watching" : "Change it"), .primary, .yes, "card.changeIt") { respond(.schedule(true)) },
               no: button(ask.spec.isWatch ? "Not now" : "Don’t change", .secondary, .no, "card.dontChange") { respond(.schedule(false)) })
      }
    case .scheduleChange(let ask):
      if ask.canDecide {
        layout(yes: button(answeringYes ? "Saving…" : "Change it", .primary, .yes, "card.changeIt") { respond(.scheduleChange(true)) },
               no: button("Don’t change", .secondary, .no, "card.dontChange") { respond(.scheduleChange(false)) })
      }
    case .skill:
      skillLayout(save: button(answeringYes ? "Saving…" : "Save skill", .primary, .yes, "card.saveSkill", blocked: skill?.problem != nil, save),
                  edit: button("Edit", .secondary, .back, "card.edit", edit),
                  dismiss: button("Dismiss", .secondary, .no, "card.dismissSkill") { respond(.dismissSkill) })
    case .review(let ask):
      let allow = answeringYes && (ask.kind == .rule || ask.kind == .preference) ? "Saving…" : ask.allow
      layout(yes: button(allow, .primary, .yes, "card.allow") { respond(.policy(true)) },
             no: button(ask.deny, .secondary, .no, "card.deny") { respond(.policy(false)) })
    case .sheet:
      layout(yes: button("Run once", .primary, .yes, "card.runOnce") { respond(.policy(true)) },
             no: button("Don’t run", .secondary, .no, "card.dontRun") { respond(.policy(false)) })
    case .plan:
      layout(yes: button("Go ahead", .primary, .yes, "card.goAhead") { respond(.goAhead(goal)) },
             no: button("Don’t go ahead", .secondary, .no, "card.dontGoAhead") { respond(.dontGoAhead) })
    case .access, .secretFill:
      layout(yes: button("Run once", .primary, .yes, "card.runOnce") { respond(.policy(true)) },
             no: button("Don’t run", .secondary, .no, "card.dontRun") { respond(.policy(false)) })
    case .narrow:
      layout(yes: button(answeringYes ? "Saving…" : "Save & continue", .primary, .yes, "card.narrow", save),
             no: button("Don’t add rule", .secondary, .no, "card.narrow.deny") { respond(.policy(false)) })
    case .rule:
      layout(yes: button(answeringYes ? "Saving…" : "Keep rule", .primary, .yes, "card.keepRule") { respond(.keepRule(true)) },
             no: button("Drop", .secondary, .no, "card.dropRule") { respond(.keepRule(false)) })
    case .credential(let ask):
      let allow = activity.busy == .answering(.saveSecret) ? "Saving…" : ask.allow
      layout(yes: button(allow, .primary, .yes, "card.credential.allow") { ask.kind == .grant ? respond(.useSecret) : save() },
             no: button("Cancel", .quiet, .no, "card.credential.cancel") { respond(.cancelSecret) })
    default: EmptyView()
    }
    }
  }

  @ViewBuilder private func skillLayout(save: CardButton, edit: CardButton, dismiss: CardButton) -> some View {
    if CardLayout.isPhone {
      VStack(spacing: 8) {
        save
        if typeSize.isAccessibilitySize {
          edit
          dismiss
        } else {
          HStack(spacing: 8) { edit; dismiss }
        }
      }
    } else {
      HStack(spacing: 8) { Spacer(); dismiss; edit; save }
    }
  }

  private func button(_ label: String, _ kind: CardButton.Kind, _ choice: CardAnswer.Choice, _ identifier: String, blocked: Bool = false,
                      _ action: @escaping () -> Void) -> CardButton {
    CardButton(label: label, kind: kind, dimmed: blocked ? 0.4 : dim(choice), identifier: identifier, action: action)
  }

  private func dim(_ choice: CardAnswer.Choice) -> Double {
    if held || activity.notice == .unknown { return 0.4 }
    switch activity.busy {
    case nil: return 1
    case .answering(let answer) where answer.choice == choice: return 0.6
    default: return 0.4
    }
  }

  @ViewBuilder private func layout(yes: CardButton, back: CardButton? = nil, no: CardButton?) -> some View {
    if CardLayout.isPhone {
      VStack(spacing: 8) {
        yes
        if let back, let no {
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { no; back.fixedSize(horizontal: true, vertical: false) }
            VStack(spacing: 8) { back; no }
          }
        } else {
          no
        }
      }
    } else {
      HStack(spacing: 8) {
        if no?.kind == .quiet { no; Spacer() } else { Spacer(); no }
        if let back { back }
        yes
      }
    }
  }
}

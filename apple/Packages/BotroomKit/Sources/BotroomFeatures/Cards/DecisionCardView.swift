import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct CardWords {
  let card: DecisionCard
  let bot: String

  func eyebrow(for typeSize: DynamicTypeSize) -> String {
    switch card.content {
    case .send: "\(bot) wants to send"
    case .command: card.source == .approval ? "\(bot)’s coding agent wants to act" : "\(bot) wants to run a command"
    case .tool(let tool):
      tool.words.map { "\(bot) wants to \($0)" } ?? (tool.destination != nil ? "\(bot) wants to read" : "\(bot) wants to reach the web")
    case .question: "\(bot) needs an answer"
    case .timezone: "\(bot) needs a setting"
    case .settingChange: "\(bot) prepared a setting change"
    case .schedule(let ask):
      if case .watch(let watch) = ask.spec { "\(bot) wants to watch \(watch.watched)" } else { ask.hasPassed ? "Schedule expired" : "\(bot) wants to change a setting" }
    case .scheduleChange: "\(bot) wants to change a setting"
    case .skill(let ask): "\(bot) drafted \(ask.updates ? "a change to a skill" : "a skill")"
    case .review(let ask): ask.kind == .preference ? "\(bot) wants to change a setting" : "\(bot) needs your approval"
    case .sheet: "\(bot) wants to make a sheet"
    case .plan(let plan): plan.eyebrow
    case .access(let ask): "\(ask.bot.name) needs your approval"
    case .secretFill(let ask): "\(ask.bot.name) needs your approval"
    case .narrow(let ask): "\(ask.bot.name) needs a folder"
    case .credential(let ask): ask.oneTime ? "\(ask.bot.name) needs a one-time code" : "\(ask.bot.name) needs a credential"
    case .rule: typeSize.isAccessibilitySize ? bot : "A rule for \(bot) needs your decision"
    case .setup(let ask): SetupWords.eyebrow(ask, bot: bot)
    case .handOff: "\(bot) needs you"
    case .blocked: "\(bot) was blocked"
    }
  }

  var progress: String? {
    guard case .question(let ask) = card.content, ask.questions.count > 1 else { return nil }
    return "Question \(ask.step + 1) of \(ask.questions.count)"
  }

  var title: String {
    switch card.content {
    case .send: "Send 1 email"
    case .command(let command): card.source == .approval ? "Allow this on \(command.computer)?" : "Run this on \(command.computer)?"
    case .tool(let tool):
      tool.title ?? tool.words.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? tool.destination.map { "Read from \($0)" } ?? "Reach the web"
    case .question(let ask): ask.current?.text ?? "A question about your task"
    case .timezone: "Choose a workspace timezone"
    case .settingChange(let ask): ask.title
    case .schedule(let ask):
      if case .watch(let watch) = ask.spec { "Start this \(watch.kind)?" } else { "Add this schedule?" }
    case .scheduleChange(let ask): "Change \(ask.target)’s schedules?"
    case .skill(let ask): ask.updates ? "Review this change before it’s saved" : "Review this skill before it’s saved"
    case .review(let ask): ask.title
    case .sheet(let ask): ask.summary
    case .plan(let plan): plan.title
    case .access: AccessAsk.title
    case .secretFill(let ask): ask.title
    case .narrow(let ask): ask.question
    case .credential(let ask): ask.title
    case .rule: "Keep this rule?"
    case .setup(let ask): ask.question?.text ?? SetupWords.reviewTitle
    case .handOff(let ask): ask.need
    case .blocked(let crossing): crossing
    }
  }

  static func changeRequested(_ bot: String) -> String {
    "Change requested. This email hasn’t been sent. If \(bot) changes it, review the new card before sending."
  }

  static func provenance(read: [String], privateData: Bool) -> String {
    var counts: [(String, Int)] = []
    for name in read {
      if let index = counts.firstIndex(where: { $0.0 == name }) { counts[index].1 += 1 } else { counts.append((name, 1)) }
    }
    let label = privateData ? "Private" : "Public"
    guard !counts.isEmpty else { return "\(label) data" }
    return "Read: " + counts.prefix(3).map { "\($0.0) \($0.1)" }.joined(separator: " · ") + " · \(label)"
  }
}

struct DecisionCardView: View {
  let card: DecisionCard
  let bot: RosterBot
  let activity: CardActivity
  let held: Bool
  let timeZone: TimeZone
  let address: BotroomAddress
  let botId: String
  let chatId: String
  let moreAfter: Int
  var arriving = false
  let answer: (ApprovalAnswer, EmailEdit?) -> Void
  let checkAgain: () -> Void
  let askChange: (String) -> Void
  let keep: (String) -> Void
  let respond: (CardAnswer) -> Void
  let saveSecret: (SecretValues) -> Void
  let cancelAsk: () -> Void
  let clearNotice: () -> Void

  @Environment(\.openURL) private var openURL
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var entry: String
  @State private var skill: SkillEdit?
  @State private var editingSkill = false
  @State private var problem: String?
  @State private var draft: SendDraft?
  @State private var asking = false
  @State private var note = ""
  @State private var goal: GoalChoice?
  @State private var granting: GrantBinding?
  @State private var always: AlwaysAllowBinding?
  @State private var secrets: SecretEntry

  private enum Choice { case allow, deny, edit }

  init(card: DecisionCard, bot: RosterBot, activity: CardActivity, held: Bool, timeZone: TimeZone, address: BotroomAddress,
       botId: String, chatId: String, moreAfter: Int, arriving: Bool = false, answer: @escaping (ApprovalAnswer, EmailEdit?) -> Void,
       checkAgain: @escaping () -> Void, askChange: @escaping (String) -> Void, entry: String, keep: @escaping (String) -> Void,
       respond: @escaping (CardAnswer) -> Void, saveSecret: @escaping (SecretValues) -> Void,
       cancelAsk: @escaping () -> Void = {}, clearNotice: @escaping () -> Void = {}) {
    self.card = card
    self.bot = bot
    self.activity = activity
    self.held = held
    self.timeZone = timeZone
    self.address = address
    self.botId = botId
    self.chatId = chatId
    self.moreAfter = moreAfter
    self.arriving = arriving
    self.answer = answer
    self.checkAgain = checkAgain
    self.askChange = askChange
    self.keep = keep
    self.respond = respond
    self.saveSecret = saveSecret
    self.cancelAsk = cancelAsk
    self.clearNotice = clearNotice
    _entry = State(initialValue: entry)
    _secrets = State(initialValue: SecretEntry())
    if case .plan(let plan) = card.content { _goal = State(initialValue: plan.goal?.choice) }
    guard case .skill(let ask) = card.content else {
      _skill = State(initialValue: nil)
      return
    }
    _skill = State(initialValue: SkillEdit(entry: entry) ?? ask.draft)
  }

  private var words: CardWords { CardWords(card: card, bot: bot.name) }
  private var working: Bool { activity.busy != nil }
  private var send: SendAsk? { if case .send(let ask) = card.content { ask } else { nil } }

  private func dim(_ choice: Choice) -> Double {
    if held || activity.notice == .unknown { return 0.4 }
    guard activity.busy != nil else { return 1 }
    switch (activity.busy, choice) {
    case (.deciding(.allow), .allow), (.deciding(.deny), .deny): return 0.6
    default: return 0.4
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      header
      VStack(alignment: .leading, spacing: 4) {
        if let progress = words.progress { Text(progress).font(Typography.caption).foregroundStyle(Palette.muted) }
        Text(draft != nil ? "Edit the email" : words.title).font(Typography.name).fixedSize(horizontal: false, vertical: true)
      }
      if let intent = card.intent {
        Text("\(bot.name) says: \(intent)").font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      content
      if card.isOwnerOnlyBlocked {
        Text("Only the owner of this bot can decide this.").font(Typography.meta).foregroundStyle(Palette.muted)
          .accessibilityIdentifier("card.ownerOnly")
      }
      if held {
        Text("\(Copy.reconnecting) You can decide once Botroom is back.").font(Typography.meta).foregroundStyle(Palette.muted)
          .accessibilityIdentifier("card.held")
      }
      if let problem = problem ?? skill?.problem {
        Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).accessibilityIdentifier("card.problem")
      }
      if let notice = activity.notice, let text = notice.text(for: card) {
        VStack(alignment: .leading, spacing: 6) {
          Text(text).font(Typography.meta).foregroundStyle(notice.isFailure ? Palette.destructive : Palette.muted)
            .accessibilityIdentifier("card.notice")
          if notice == .unknown {
            Button("Check again", action: checkAgain).buttonStyle(.plain).font(Typography.meta).foregroundStyle(Palette.foreground).underline()
              .frame(minHeight: CardLayout.isPhone ? 36 : 24, alignment: .leading)
              .accessibilityIdentifier("card.checkAgain")
          }
        }
      }
      if activity.askSent {
        Text(CardWords.changeRequested(bot.name))
          .font(Typography.meta).foregroundStyle(Palette.muted).accessibilityIdentifier("card.askSent")
      }
      if asking, !activity.askSent { askForm }
      buttons
      if moreAfter > 0 {
        Text("\(moreAfter) more after this").font(Typography.caption).foregroundStyle(Palette.muted)
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Palette.border, lineWidth: 1))
    .overlay(alignment: .top) { if arriving { ThresholdLine() } }
    .offset(y: arriving ? -4 : 0)
    .sheet(isPresented: Binding(get: { granting != nil && granting == binding }, set: { if !$0, !working { granting = nil; if activity.notice?.isFailure == true { clearNotice() } } })) { grantSheet }
    .onChange(of: binding) { _, now in
      guard granting != nil, granting != now else { return }
      granting = nil
      if card.isPending { problem = CardNotice.changed.text(for: card) }
    }
    .onChange(of: activity.notice) { _, notice in
      if [.changed, .unknown, .expired].contains(notice) { granting = nil; always = nil }
      if notice?.isFailure == true { Haptics.play(.error) }
    }
    .onChange(of: problem) { _, next in
      if next != nil { Haptics.play(.error) }
    }
    .task(id: granting) {
      guard granting != nil, let deadline = card.deadline else { return }
      try? await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow)))
      if !Task.isCancelled { granting = nil }
    }
    .sheet(isPresented: Binding(get: { always != nil && always == alwaysBinding }, set: { if !$0, !working { always = nil; if activity.notice?.isFailure == true { clearNotice() } } })) { alwaysSheet }
    .onChange(of: alwaysBinding) { _, now in
      guard always != nil, always != now else { return }
      always = nil
      if card.isPending { problem = CardNotice.changed.text(for: card) }
    }
    .onChange(of: secrets.isEmpty) { _, empty in if !empty { problem = nil } }
    .onChange(of: entry) { _, value in
      problem = nil
      keep(value)
    }
    .onChange(of: skill) { _, value in
      guard let value, case .skill(let ask) = card.content else { return }
      problem = nil
      keep(value == ask.draft ? "" : value.entry)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("card.\(card.id)")
  }

  private var header: some View {
    let label = Text(words.eyebrow(for: typeSize)).font(Typography.meta).foregroundStyle(Palette.muted)
    let time = card.created.map { Text(DecisionCard.time($0, zone: timeZone)).font(Typography.caption).foregroundStyle(Palette.muted) }
    return HStack(spacing: 8) {
      RosterFace(bot: bot, size: FaceSize.transcript)
      if typeSize.isAccessibilitySize {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 8) { label; Spacer(minLength: 8); time }
          VStack(alignment: .leading, spacing: 2) { label; time }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
      } else {
        label
        Spacer(minLength: 8)
        time
      }
      if send != nil, !card.isOwnerOnlyBlocked, draft == nil, !working, !held, !asking, !activity.askSent {
        Menu {
          if binding != nil { Button("Grant…", systemImage: "checkmark.shield", action: openGrant) }
          Button("Ask \(bot.name) to change it…", systemImage: "text.bubble") { asking = true }
        } label: {
          Image(systemName: "ellipsis").font(.system(size: 14, weight: .medium)).foregroundStyle(Palette.muted)
            .frame(width: CardLayout.isPhone ? 36 : 28, height: CardLayout.isPhone ? 36 : 28)
            .tactileHover(in: Circle(), opacity: 0.78)
            .contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .accessibilityLabel("More").accessibilityIdentifier("card.more")
      }
    }
  }

  @ViewBuilder private var content: some View {
    switch card.content {
    case .send(let ask):
      if let draft, ask.isReviewable {
        SendEditorView(draft: Binding(get: { draft }, set: { self.draft = $0 }), ask: ask)
      } else if ask.isReviewable {
        SendBodyView(send: ask)
        Text(CardWords.provenance(read: ask.read, privateData: true)).font(Typography.caption).foregroundStyle(Palette.muted)
        CardDisclosure(label: "Show exact action") {
          VStack(alignment: .leading, spacing: 2) {
            Text("Card \(card.rawId)")
            Text("Tool gmail_send")
          }
          .font(Typography.mono).foregroundStyle(Palette.muted).textSelection(.enabled)
        }
      } else {
        Text("The draft is incomplete. You can decline it and ask for a new draft.").font(Typography.meta).foregroundStyle(Palette.muted)
      }
    case .command(let command):
      CommandBodyView(command: command.command, folder: command.folder)
      if let offer = command.offer { OfferView(offer: offer) } else { ReasonView(reason: command.reason, flagged: command.flagged) }
      if card.source == .policy {
        Text(CardWords.provenance(read: command.read, privateData: command.privateData)).font(Typography.caption).foregroundStyle(Palette.muted)
      }
      if !command.ownsComputer { Text("Waiting for the account that added this computer to decide.").font(Typography.meta).foregroundStyle(Palette.muted) }
    case .tool(let tool):
      CommandBodyView(command: tool.arguments.isEmpty ? tool.tool : "\(tool.tool) \(tool.arguments)", folder: nil)
      if let offer = tool.offer { OfferView(offer: offer) }
      ReasonView(reason: tool.reason, flagged: [])
      Text(CardWords.provenance(read: tool.read, privateData: tool.privateData)).font(Typography.caption).foregroundStyle(Palette.muted)
      if tool.grantOnly {
        Text("Nothing reached this site. After a grant, the bot runs the step again.").font(Typography.caption).foregroundStyle(Palette.muted)
          .fixedSize(horizontal: false, vertical: true)
      }
    case .question(let ask):
      QuestionBodyView(question: ask.current, entry: $entry, busy: working, save: save)
    case .timezone(let ask):
      TimezoneBodyView(ask: ask, choice: $entry, busy: working)
    case .settingChange(let ask):
      SettingChangeBodyView(ask: ask, bot: bot.name)
    case .schedule(let ask):
      ScheduleBodyView(ask: ask)
    case .scheduleChange(let ask):
      ScheduleChangeBodyView(ask: ask)
    case .skill(let ask):
      if let skill {
        let edit = Binding(get: { self.skill ?? skill }, set: { self.skill = $0 })
        SkillBodyView(ask: ask, edit: edit, busy: working)
          .sheet(isPresented: $editingSkill) { SkillEditSheet(edit: edit) }
      }
    case .review(let ask):
      ReviewBodyView(ask: ask, deadline: card.deadline, zone: timeZone)
    case .sheet(let ask):
      SheetBodyView(ask: ask, deadline: card.deadline, zone: timeZone)
    case .plan(let plan):
      PlanBodyView(plan: plan, zone: timeZone, choice: $goal, busy: working || card.isOwnerOnlyBlocked)
    case .access(let ask):
      ExactReviewBody(words: [AccessAsk.help, ask.preview], rows: ask.rows, exact: ask.exact, deadline: card.deadline, zone: timeZone)
    case .secretFill(let ask):
      ExactReviewBody(words: [ask.words], rows: ask.rows, exact: ask.exact, deadline: card.deadline, zone: timeZone)
    case .narrow(let ask):
      NarrowBodyView(ask: ask, entry: $entry, busy: working || card.isOwnerOnlyBlocked)
    case .credential(let ask):
      CredentialBody(ask: ask, entry: secrets, address: address, busy: working)
    case .rule(let ask):
      RuleBodyView(ask: ask, source: ask.source.map { address.url("/b/\(botId)/c/\($0.chatId)?at=entry-\($0.entryId)") })
    case .setup(let ask):
      SetupBodyView(ask: ask, chatId: chatId, entry: $entry, busy: working, held: held, save: save) { reply(.setup(.pause)) }
    case .handOff:
      Text("Answer this one in Botroom on the web.").font(Typography.meta).foregroundStyle(Palette.muted)
    case .blocked:
      EmptyView()
    }
  }

  private var askForm: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("What should \(bot.name) change?").font(Typography.meta.weight(.medium))
      TextField("For example: leave out my account number", text: $note, axis: .vertical)
        .textFieldStyle(.plain).font(Typography.meta).padding(10)
        .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border, lineWidth: 1))
        .accessibilityIdentifier("card.askField")
      HStack(spacing: 8) {
        CardButton(label: "Cancel", kind: .secondary, dimmed: working ? 0.4 : 1, identifier: "card.askCancel") {
          asking = false
          note = ""
          cancelAsk()
        }
        CardButton(label: activity.busy == .asking ? "Sending…" : "Send note", kind: .secondary,
                   dimmed: note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || working ? 0.4 : 1, identifier: "card.askSend") {
          askChange(note)
        }
      }
      Text("This goes to \(bot.name) as a message. It does not send or change this email.").font(Typography.caption).foregroundStyle(Palette.muted)
    }
  }

  @ViewBuilder private var buttons: some View {
    switch card.content {
    case .send(let ask):
      if !card.isOwnerOnlyBlocked { sendButtons(ask) }
    case .command(let command):
      if command.ownsComputer {
        runButtons(send: command.offer?.sink == .send)
        if let exact = alwaysBinding?.command { alwaysButton(exact) }
      }
    case .tool(let tool):
      if !card.isOwnerOnlyBlocked {
        if tool.grantOnly {
          grantOnlyButtons
        } else {
          runButtons(send: false)
        }
      }
    case .question, .timezone, .settingChange, .schedule, .scheduleChange, .skill, .review, .sheet, .plan, .access, .secretFill, .narrow, .credential, .rule:
      AskButtons(card: card, activity: activity, held: held, skill: skill, goal: goal, edit: { editingSkill = true }, save: save, respond: reply)
    case .setup(let ask):
      SetupButtons(ask: ask, activity: activity, held: held, save: save, respond: reply)
    case .handOff:
      CardButton(label: "Open on the web", kind: .secondary, identifier: "card.openOnWeb") {
        openURL(CardLink.web(address, botId: botId, chatId: chatId, card: card.id))
      }
    case .blocked:
      EmptyView()
    }
  }

  private func save() {
    switch card.content {
    case .question:
      guard !entry.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { problem = "Choose a suggestion or write an answer."; return }
      respond(.answer(entry))
    case .setup:
      guard !entry.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { problem = SetupWords.empty; return }
      respond(.setup(.answer(entry)))
    case .timezone:
      guard !entry.isEmpty else { problem = "Choose a timezone."; return }
      respond(.timezone(entry))
    case .skill(let ask):
      guard let skill, skill.problem == nil else { return }
      respond(.saveSkill(skill.changes(from: ask.draft)))
    case .narrow:
      let answer = NarrowEntry(entry: entry)
      guard answer.isComplete else { problem = "Choose a computer folder and enter the path."; return }
      respond(.narrow(workspace: answer.workspace, folder: answer.folder))
    case .credential(let ask):
      if let missing = secrets.missing(ask) { problem = "Enter \(missing.label.lowercased())."; return }
      problem = nil
      saveSecret(secrets.take(for: ask))
    default: break
    }
  }

  private func reply(_ answer: CardAnswer) {
    secrets.clear()
    problem = nil
    respond(answer)
  }

  private var binding: GrantBinding? { GrantBinding(card) }

  @ViewBuilder private var grantSheet: some View {
    if let granting, let grant = card.grantOffer {
      GrantSheet(offer: granting.offer, bot: granting.bot, crossing: grant.crossing, busy: working, held: held,
                 notice: activity.notice.flatMap { $0.isFailure ? $0.text(for: card) : nil }) { choice in
        guard self.granting == binding else { return }
        respond(.grant(choice))
      }
    }
  }

  private func openGrant() {
    problem = nil
    clearNotice()
    granting = binding
  }

  private var alwaysBinding: AlwaysAllowBinding? { AlwaysAllowBinding(card) }

  private func alwaysButton(_ exact: ExactCommand) -> some View {
    Button {
      problem = nil
      clearNotice()
      always = alwaysBinding
    } label: {
      Text(exact.label(exact.bot.name)).font(Typography.meta).foregroundStyle(Palette.muted).underline().multilineTextAlignment(.center)
        .frame(maxWidth: .infinity, minHeight: CardLayout.isPhone ? 44 : 24, alignment: CardLayout.isPhone ? .center : .trailing).contentShape(Rectangle())
    }
    .buttonStyle(CardButtonStyle())
    .opacity(CardButton.visualOpacity(for: dim(.edit)))
    .disabled(dim(.edit) < 1)
    .accessibilityIdentifier("card.always")
  }

  @ViewBuilder private var alwaysSheet: some View {
    if let always {
      AlwaysAllowSheet(command: always.command, busy: working, held: held, notice: activity.notice.flatMap { $0.isFailure ? $0.text(for: card) : nil }) {
        guard self.always == alwaysBinding else { return }
        respond(.alwaysAllow)
      }
    }
  }

  private func decide(_ choice: ApprovalAnswer, edit: EmailEdit? = nil) { answer(choice, edit) }

  @ViewBuilder private func sendButtons(_ ask: SendAsk) -> some View {
    let sendLabel = activity.busy == .deciding(.allow) ? "Sending…" : "Send"
    if !ask.isReviewable {
      CardButton(label: "Don’t send", kind: .destructive, dimmed: dim(.deny)) { decide(.deny) }
    } else if let current = draft {
      let check = current.check(against: ask)
      let layout = CardLayout.isPhone
      let cancel = CardButton(label: "Cancel edit", kind: .secondary, dimmed: dim(.edit), identifier: "card.cancelEdit") { draft = nil }
      let sendNow = CardButton(label: sendLabel, kind: .primary, dimmed: check.canSend ? dim(.allow) : 0.4, identifier: "card.send") {
        decide(.allow, edit: check.changed ? check.edit : nil)
      }
      if layout { VStack(spacing: 8) { sendNow; cancel } } else { HStack(spacing: 8) { Spacer(); cancel; sendNow } }
    } else if CardLayout.isPhone {
      VStack(spacing: 8) {
        CardButton(label: sendLabel, kind: .primary, dimmed: dim(.allow), identifier: "card.send") { decide(.allow) }
        HStack(spacing: 8) {
          CardButton(label: "Edit", kind: .secondary, dimmed: dim(.edit), identifier: "card.edit") { asking = false; draft = SendDraft(ask) }
          CardButton(label: "Don’t send", kind: .destructive, dimmed: dim(.deny), identifier: "card.dontSend") { decide(.deny) }
        }
      }
    } else {
      HStack(spacing: 8) {
        Spacer()
        CardButton(label: "Don’t send", kind: .destructive, dimmed: dim(.deny), identifier: "card.dontSend") { decide(.deny) }
        CardButton(label: "Edit", kind: .secondary, dimmed: dim(.edit), identifier: "card.edit") { asking = false; draft = SendDraft(ask) }
        CardButton(label: sendLabel, kind: .primary, dimmed: dim(.allow), identifier: "card.send") { decide(.allow) }
      }
    }
  }

  private func runButtons(send: Bool) -> some View {
    GrantButtons(yes: CardButton(label: "Run once", kind: .primary, dimmed: dim(.allow), identifier: "card.runOnce") { decide(.allow) },
                 grant: binding == nil ? nil : CardButton(label: "Grant…", kind: .secondary, dimmed: dim(.edit), identifier: "card.grant", action: openGrant),
                 no: CardButton(label: "Don’t run", kind: send ? .destructive : .secondary, dimmed: dim(.deny), identifier: "card.dontRun") { decide(.deny) })
  }

  private var grantOnlyButtons: some View {
    GrantButtons(yes: nil,
                 grant: binding == nil ? nil : CardButton(label: "Grant…", kind: .primary, dimmed: dim(.edit), identifier: "card.grant", action: openGrant),
                 no: CardButton(label: "Don’t allow", kind: .secondary, dimmed: dim(.deny), identifier: "card.dontAllow") { decide(.deny) })
  }
}

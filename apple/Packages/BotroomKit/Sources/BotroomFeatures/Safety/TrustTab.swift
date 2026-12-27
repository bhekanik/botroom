import BotroomCore
import BotroomDesign
import SwiftUI

struct TrustTab: View {
  let bot: RosterBot
  let name: String
  let room: RoomStore
  let openPermissions: () -> Void
  @State private var revoking: Capability?

  private var store: BotTrustStore { room.safety.trust(forBot: bot.id) }
  private var profile: BotProfileStore { room.botProfiles.store(forBot: bot.id) }
  private var trust: TrustStore { room.safety.trust }
  private var value: SafetyWorkspace? { store.value }
  private var mine: Bool { value?.bot(bot.id)?.mine == true }

  var body: some View {
    if let ledger = trust.value {
      TrustFacts(name: name, reach: ledger.reach(forBot: bot.id), exits: exits(ledger), own: BoundaryWords.own(host: value?.host(ofBot: bot.id), in: ledger.computers))
    } else if trust.problem != nil {
      Section {
        Text("Trust didn’t load.").font(Typography.meta).foregroundStyle(Palette.destructive)
        Button(Copy.tryAgain) { Task { await trust.refresh() } }.foregroundStyle(Palette.primary).disabled(trust.busy).accessibilityIdentifier("trust.retry")
      }
    } else {
      Section { ProfileSkeleton() }
    }
    if let ledger = trust.value {
      Section("Can reach") { reach(ledger) }
    }
    if let safety = profile.value?.safety {
      Section("Rules") {
        Button {
          Haptics.play(.tap)
          openPermissions()
        } label: { ProfileRow(label: "Permissions", help: safety.permissions) { ProfileChevron() } }
          .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 8))
          .accessibilityIdentifier("profile.permissions")
      }
    }
    Section("This chat read") {
      if let read = value?.read {
        if read.isEmpty {
          quiet(store.hasChat ? "Nothing from outside in the latest request." : "Talk to \(name) first to see what it read.").accessibilityIdentifier("trust.read.empty")
        }
        ForEach(read) { ProfileRow(label: $0.name, help: $0.help) }
      } else if let error = store.readError {
        ProfileProblemText(error)
        Button(Copy.tryAgain) { Task { await store.refresh() } }.disabled(store.busy)
      } else {
        ProgressView()
      }
    }
    if let ledger = trust.value {
      Section("Last crossings") {
        let crossings = ledger.crossings(forBot: bot.id)
        if crossings.isEmpty { quiet("No crossings yet.") }
        ForEach(crossings) { ProfileRow(label: $0.text, help: [$0.outcome, $0.at.map(SafetyDay.short)].compactMap { $0 }.joined(separator: " · ")) }
      }
    }
    Section {
      Link(destination: SettingsPlace.safety.url(room.profile.address)) { ProfileRow(label: "Manage in Settings → Safety") { ProfileChevron() } }
        .buttonStyle(.plain)
        .accessibilityIdentifier("trust.manage")
    }
    .sheet(item: $revoking) { capability in
      ConfirmSheet(title: "Revoke this grant?",
                   message: "\(capability.isEveryBot ? "All of your bots" : name) will stop being allowed to \(capability.name). The next request will ask again.",
                   confirm: "Revoke grant", cancel: "Keep grant") {
        await trust.revoke(capability)
      }
      .onDisappear { trust.abandon(.capability(capability.id)) }
    }
    .onChange(of: trust.settledLate) { _, change in
      if case .revoke = change { revoking = nil }
    }
  }

  @ViewBuilder private func reach(_ ledger: TrustLedger) -> some View {
    let grants = ledger.capabilities(forBot: bot.id)
    if grants.isEmpty { quiet(TrustLedger.grantsEmpty).accessibilityIdentifier("trust.grants.empty") }
    ForEach(grants) { capability in
      let help = [capability.dataWords] + capability.limits + [capability.lastUsed(), capability.lasts(SafetyDay.short)]
      SafetyRow(title: "\(capability.verb) \(capability.to)", help: help.compactMap { $0 }.joined(separator: " · "), problem: revoking == nil ? trust.problem(for: .capability(capability.id)) : nil) {
        if mine && !capability.isEveryBot {
          RowAction(words: trust.pending == .revoke(capability) ? "Revoking…" : "Revoke", destructive: true, label: "Revoke \(capability.name)", identifier: "trust.revoke.\(capability.id)") {
            revoking = capability
          }
          .disabled(!trust.canPress)
        } else if capability.isEveryBot {
          Text("All bots")
            .font(Typography.caption.weight(.medium))
            .foregroundStyle(Palette.muted)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Palette.accent, in: Capsule())
        }
      }
      .font(Typography.body)
    }
    if trust.problemTarget == nil, let problem = trust.problem { ProfileProblemText(problem) }
    if trust.problem != nil, !trust.canChange {
      Button("Check again") { Task { await trust.refresh() } }.foregroundStyle(Palette.primary).disabled(trust.busy).accessibilityIdentifier("trust.check")
    }
  }

  private func exits(_ ledger: TrustLedger) -> [BotReach.Exit] { ledger.reach(forBot: bot.id)?.exits ?? ledger.capabilities(forBot: bot.id).map(\.exit) }

  private func quiet(_ words: String) -> some View { Text(words).font(Typography.meta).foregroundStyle(Palette.muted) }
}

private struct TrustFacts: View {
  let name: String
  let reach: BotReach?
  let exits: [BotReach.Exit]
  let own: String?

  var body: some View {
    Section("What \(name) can do") {
      TrustFact(sentence: (reach?.privateData.reads ?? 0) > 0 ? "Can read private data" : "Has not read private data",
                evidence: (reach?.privateData ?? .none).evidence("private data", SafetyDay.short), identifier: "private")
      TrustFact(sentence: (reach?.outside.reads ?? 0) > 0 ? "Can read outside content" : "Has not read outside content",
                evidence: (reach?.outside ?? .none).evidence("outside content", SafetyDay.short), identifier: "outside")
      TrustFact(sentence: exits.isEmpty && own == nil ? "Cannot send out" : "Can send out", evidence: out, identifier: "out")
    }
  }

  private var out: String {
    let list = exits.isEmpty ? TrustLedger.noGrants : exits.map(\.verbLine).joined(separator: " · ")
    return [list, own].compactMap { $0 }.joined(separator: exits.isEmpty ? " " : " · ")
  }
}

private struct TrustFact: View {
  let sentence: String
  let evidence: String
  let identifier: String
  @State private var open = false

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ProfileRow(label: sentence) {
        Button(open ? "Hide evidence" : "Show evidence") { open.toggle() }
          .font(Typography.meta).buttonStyle(.plain).foregroundStyle(Palette.primary)
          .frame(minHeight: CardLayout.isPhone ? 44 : 24)
          .accessibilityLabel("\(open ? "Hide" : "Show") evidence: \(sentence)")
          .accessibilityIdentifier("trust.evidence.\(identifier)")
      }
      if open {
        Text(evidence).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("trust.evidence.\(identifier).words")
      }
    }
  }
}

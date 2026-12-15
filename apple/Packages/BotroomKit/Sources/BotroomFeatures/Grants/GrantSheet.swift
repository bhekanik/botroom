import BotroomCore
import BotroomDesign
import SwiftUI

struct GrantBinding: Equatable {
  let cardId: String
  let fingerprint: String
  let revision: Int
  let offer: GrantOffer
  let bot: TrustBot

  init?(_ card: DecisionCard) {
    guard card.isPending, let grant = card.grantOffer, grant.offer.defaultExpiry != nil else { return nil }
    if let deadline = card.deadline, deadline <= .now { return nil }
    cardId = card.id
    fingerprint = card.fingerprint
    revision = card.revision
    offer = grant.offer
    bot = grant.bot
  }
}

struct GrantSheet: View {
  let offer: GrantOffer
  let bot: TrustBot
  let crossing: String
  let busy: Bool
  let held: Bool
  let notice: String?
  let grant: (GrantChoice) -> Void
  private static let title = "Grant this crossing?"
  @State private var expiry: GrantExpiry?
  @State private var scope = GrantScope.bot
  @Environment(\.dismiss) private var dismiss

  init(offer: GrantOffer, bot: TrustBot, crossing: String, busy: Bool, held: Bool, notice: String?, grant: @escaping (GrantChoice) -> Void) {
    self.offer = offer
    self.bot = bot
    self.crossing = crossing
    self.busy = busy
    self.held = held
    self.notice = notice
    self.grant = grant
    _expiry = State(initialValue: offer.defaultExpiry)
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          #if os(macOS)
          Text(Self.title).font(Typography.name).accessibilityAddTraits(.isHeader)
          #endif
          VStack(alignment: .leading, spacing: 12) {
            TrustRows(rows: rows)
            Divider().overlay(Palette.border)
            choices("Scope", GrantScope.allCases, scope, identifier: "scope", words: \.words) { scope = $0 }
            Text("Every bot you own, or just this one.").font(Typography.meta).foregroundStyle(Palette.muted)
            Divider().overlay(Palette.border)
            choices("Expires", offer.expiries, expiry, identifier: "expiry", words: \.words) { expiry = $0 }
            Divider().overlay(Palette.border)
            VStack(alignment: .leading, spacing: 4) {
              Text("What would leave").font(Typography.caption).foregroundStyle(Palette.muted)
              Text(offer.preview).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("grant.preview")
          }
          .padding(16)
          .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
          .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border, lineWidth: 1))
          if held {
            Text("\(Copy.reconnecting) You can decide once Botroom is back.").font(Typography.meta).foregroundStyle(Palette.muted)
          }
          if let notice {
            Text(notice).font(Typography.meta).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("grant.notice")
          }
          buttons
        }
        .padding(16)
      }
      .background(Palette.background)
      .navigationTitle(Self.title)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
    }
    .interactiveDismissDisabled(busy)
    #if os(macOS)
    .frame(width: 480, height: 640)
    #endif
  }

  private var rows: [TrustRow] {
    [TrustRow(name: "Bot", words: scope == .account ? GrantScope.account.words : bot.name), TrustRow(name: "Crossing", words: crossing),
     TrustRow(name: "To", words: offer.to), TrustRow(name: "Data", words: offer.dataWords)] + offer.limits
  }

  @ViewBuilder private var buttons: some View {
    let cancel = CardButton(label: Copy.cancel, kind: .secondary, dimmed: busy ? 0.4 : 1, identifier: "grant.cancel") { dismiss() }
    let confirm = CardButton(label: busy ? "Granting…" : "Grant", kind: .primary, dimmed: held || expiry == nil ? 0.4 : busy ? 0.6 : 1, identifier: "grant.confirm") {
      if let expiry { grant(GrantChoice(expiry: expiry, scope: scope)) }
    }
    if CardLayout.isPhone { VStack(spacing: 8) { confirm; cancel } } else { HStack(spacing: 8) { Spacer(); cancel; confirm } }
  }

  private func choices<Choice: RawRepresentable & Hashable>(_ label: String, _ list: [Choice], _ chosen: Choice?, identifier: String,
                                                            words: KeyPath<Choice, String>, pick: @escaping (Choice) -> Void) -> some View where Choice.RawValue == String {
    VStack(alignment: .leading, spacing: 0) {
      Text(label).font(Typography.caption).foregroundStyle(Palette.muted)
      ForEach(list, id: \.self) { choice in
        ChoiceRow(words: choice[keyPath: words], chosen: choice == chosen, identifier: "grant.\(identifier).\(choice.rawValue)") { pick(choice) }
      }
    }
    .disabled(busy)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(label)
  }
}

struct ChoiceRow: View {
  let words: String
  let chosen: Bool
  let identifier: String
  let pick: () -> Void

  var body: some View {
    Button(action: pick) {
      HStack(spacing: 10) {
        Image(systemName: chosen ? "largecircle.fill.circle" : "circle").foregroundStyle(chosen ? Palette.primary : Palette.input).accessibilityHidden(true)
        Text(words).font(Typography.meta).foregroundStyle(Palette.foreground).frame(maxWidth: .infinity, alignment: .leading)
      }
      .frame(minHeight: CardLayout.isPhone ? 44 : 30)
      .fixedSize(horizontal: false, vertical: true)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(words)
    .accessibilityAddTraits(chosen ? .isSelected : [])
    .accessibilityIdentifier(identifier)
  }
}

struct TrustRows: View {
  let rows: [TrustRow]
  @ScaledMetric private var nameWidth: CGFloat = 86
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        layout {
          Text(row.name).foregroundStyle(Palette.muted).frame(width: typeSize.isAccessibilitySize ? nil : nameWidth, alignment: .leading)
          Text(row.words).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
        }
        .font(Typography.meta)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("trust.row.\(row.name)")
      }
    }
  }
}

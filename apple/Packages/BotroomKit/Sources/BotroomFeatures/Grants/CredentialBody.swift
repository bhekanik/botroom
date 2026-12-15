import BotroomCore
import BotroomDesign
import Combine
import SwiftUI

struct CredentialBody: View {
  let ask: CredentialAsk
  let entry: SecretEntry
  let address: BotroomAddress
  let busy: Bool
  @Environment(\.openURL) private var openURL

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(ask.instruction).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
      if !ask.purpose.isEmpty {
        VStack(alignment: .leading, spacing: 2) {
          Text("Why this is needed").font(Typography.meta.weight(.medium)).foregroundStyle(Palette.foreground)
          Text(ask.purpose).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
      }
      if let howTo = ask.howTo { guide(howTo) }
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Image(systemName: "lock").font(.system(size: 11)).foregroundStyle(Palette.muted).accessibilityHidden(true)
        Text(storage).font(Typography.caption).foregroundStyle(Palette.muted).tint(Palette.foreground).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("card.credential.storage")
      }
      if ask.kind == .new {
        VStack(alignment: .leading, spacing: 12) {
          ForEach(ask.fields) { field in SecretField(field: field, oneTime: ask.oneTime, entry: entry) }
        }
        .disabled(busy)
        .modifier(SecretVisit(entry: entry))
      }
    }
  }

  private var storage: AttributedString {
    var words = AttributedString(ask.storage)
    guard ask.stays else { return words }
    var link = AttributedString(ask.home.name)
    link.link = address.url("/?settings=\(ask.home.section)")
    link.underlineStyle = .single
    words += AttributedString(" Stays until you remove it in ") + link + AttributedString(".")
    return words
  }

  private func guide(_ howTo: CredentialAsk.HowTo) -> some View {
    BodyBox {
      VStack(alignment: .leading, spacing: 6) {
        if let link = howTo.link {
          Link(destination: link) {
            Text("\(Text("How to get it").underline()) \(Text("· \(link.host() ?? "")").foregroundStyle(Palette.muted))").font(Typography.meta).foregroundStyle(Palette.foreground)
              .multilineTextAlignment(.leading)
              .frame(minHeight: CardLayout.isPhone ? 36 : 24, alignment: .leading).fixedSize(horizontal: false, vertical: true).contentShape(Rectangle())
          }
          .accessibilityIdentifier("card.credential.howTo")
        } else {
          Text("How to get it").font(Typography.meta).foregroundStyle(Palette.foreground)
        }
        ForEach(Array(howTo.steps.enumerated()), id: \.offset) { index, step in
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(index + 1).").monospacedDigit()
            Text(step).fixedSize(horizontal: false, vertical: true)
          }
          .font(Typography.meta).foregroundStyle(Palette.muted)
          .accessibilityElement(children: .combine)
        }
      }
    }
  }
}

private struct SecretField: View {
  let field: CredentialAsk.Field
  let oneTime: Bool
  let entry: SecretEntry

  private var isOneTimeCode: Bool {
    oneTime || ["code", "otp", "totp", "mfa", "pin", "passcode"].contains { field.name.localizedCaseInsensitiveContains($0) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(field.label).font(Typography.meta).foregroundStyle(Palette.foreground)
      Group {
        if field.secret { SecureField("", text: value) } else { TextField("", text: value) }
      }
      .modifier(CardField())
      .modifier(OneTimeCodeModifier(enabled: isOneTimeCode))
      .privacySensitive()
      .accessibilityLabel(field.label)
      .accessibilityIdentifier("card.credential.\(field.name)")
      if let hint = field.hint {
        Text("Format hint: \(hint)").font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  private var value: Binding<String> { Binding(get: { entry[field.name] }, set: { entry[field.name] = $0 }) }
}

private struct OneTimeCodeModifier: ViewModifier {
  let enabled: Bool

  func body(content: Content) -> some View {
    #if os(iOS)
    if enabled {
      content.textContentType(.oneTimeCode)
    } else {
      content
    }
    #else
    content
    #endif
  }
}

struct SecretVisit: ViewModifier {
  let entry: SecretEntry
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.leavingSignals) private var signals

  private var leaving: [LeavingSignal] { signals ?? LeavingSignal.all }

  func body(content: Content) -> some View {
    content
      .task {
        let visit = entry.open()
        while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
        entry.close(visit)
      }
      .onReceive(left) { _ in entry.clear() }
      .onChange(of: scenePhase) { _, phase in if phase == .background { entry.clear() } }
  }

  private var left: AnyPublisher<Notification, Never> {
    Publishers.MergeMany(leaving.map { $0.center.publisher(for: $0.name) }).receive(on: RunLoop.main).eraseToAnyPublisher()
  }
}

struct LeavingSignal {
  let center: NotificationCenter
  let name: Notification.Name

  static var all: [LeavingSignal] {
    #if os(iOS)
    [UIApplication.didEnterBackgroundNotification, UIScene.didEnterBackgroundNotification].map { LeavingSignal(center: .default, name: $0) }
    #else
    [NSApplication.didHideNotification, NSApplication.willTerminateNotification, NSWindow.didMiniaturizeNotification].map { LeavingSignal(center: .default, name: $0) }
      + [NSWorkspace.sessionDidResignActiveNotification, NSWorkspace.willSleepNotification].map { LeavingSignal(center: NSWorkspace.shared.notificationCenter, name: $0) }
    #endif
  }
}

extension EnvironmentValues {
  @Entry var leavingSignals: [LeavingSignal]? = nil
}

import BotroomCore
import BotroomDesign
import SwiftUI
#if os(macOS)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif

enum WebhookModal: Identifiable {
  case newWebhook
  case newAppTrigger
  case edit(WebhookTrigger)
  case deliveries(WebhookTrigger)

  var id: String {
    switch self {
    case .newWebhook: "new-webhook"
    case .newAppTrigger: "new-app-trigger"
    case .edit(let trigger): "edit-\(trigger.id)"
    case .deliveries(let trigger): "deliveries-\(trigger.id)"
    }
  }
}

func copyToPasteboard(_ text: String) {
  #if os(macOS)
  NSPasteboard.general.clearContents()
  NSPasteboard.general.setString(text, forType: .string)
  #elseif canImport(UIKit)
  UIPasteboard.general.string = text
  #endif
}

struct EventTriggersSection: View {
  let name: String
  let store: BotWebhooksStore
  @Binding var sheet: WebhookModal?

  var body: some View {
    Section("Event triggers") {
      if let problem = store.readError, store.value == nil {
        ProfileFailure(words: problem) { Task { await store.refresh() } }
      } else {
        ForEach(store.webhooks) { trigger in
          WebhookTriggerRow(trigger: trigger, store: store) {
            sheet = .edit(trigger)
          } inspect: {
            sheet = .deliveries(trigger)
          }
        }
        Menu {
          Button("App trigger (Gmail, GitHub…)", systemImage: "bolt.fill") {
            Haptics.play(.tap)
            sheet = .newAppTrigger
          }
          .accessibilityIdentifier("webhooks.newAppTrigger")
          Button("Webhook trigger…", systemImage: "antenna.radiowaves.left.and.right") {
            Haptics.play(.tap)
            sheet = .newWebhook
          }
          .accessibilityIdentifier("webhooks.newWebhook")
        } label: {
          Label("Add trigger…", systemImage: "plus")
            .font(Typography.body)
            .foregroundStyle(Palette.muted)
            .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .accessibilityIdentifier("webhooks.addTrigger")

        if let problem = store.problem {
          ProfileFailure(words: problem, identifier: "webhooks.problem")
        }
      }
    }
  }
}

private struct WebhookTriggerRow: View {
  let trigger: WebhookTrigger
  let store: BotWebhooksStore
  let edit: () -> Void
  let inspect: () -> Void
  @State private var wanted: Bool?
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      let layout = typeSize.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
        : AnyLayout(HStackLayout(spacing: 10))
      layout {
        Button(action: edit) {
          VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
              Image(systemName: trigger.isAppTrigger ? "bolt.fill" : "antenna.radiowaves.left.and.right")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(trigger.isAppTrigger ? Palette.info : Palette.muted)
                .accessibilityHidden(true)
              Text(trigger.label)
                .font(Typography.body)
                .foregroundStyle(Palette.foreground)
                .lineLimit(2)
              if trigger.trustedSource {
                Image(systemName: "checkmark.shield.fill")
                  .font(.system(size: 11, weight: .semibold))
                  .foregroundStyle(Palette.primary)
                  .accessibilityLabel("Trusted personal source")
              }
            }
            Text(trigger.summaryLine())
              .font(Typography.meta)
              .foregroundStyle(Palette.muted)
              .lineLimit(2)
          }
          .multilineTextAlignment(.leading)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Edit trigger “\(trigger.label)”")
        .accessibilityValue(trigger.summaryLine())
        .accessibilityIdentifier("webhooks.edit.\(trigger.id)")

        ProfileAction("Logs", color: Palette.muted, identifier: "webhooks.logs.\(trigger.id)") {
          Haptics.play(.tap)
          inspect()
        }
        .accessibilityLabel("Inspect deliveries for “\(trigger.label)”")

        Toggle("", isOn: Binding {
          wanted ?? trigger.enabled
        } set: { on in
          wanted = on
          Task {
            _ = await store.setEnabled(trigger, on)
            wanted = nil
          }
        })
        .labelsHidden()
        .toggleStyle(BotroomSwitchToggleStyle())
        .disabled(store.togglingId == trigger.id)
        .accessibilityLabel("\(wanted ?? trigger.enabled ? "Pause" : "Resume") “\(trigger.label)”")
        .accessibilityIdentifier("webhooks.toggle.\(trigger.id)")
      }
    }
    .padding(.vertical, 2)
  }
}

struct WebhookModalView: View {
  let modal: WebhookModal
  let name: String
  let store: BotWebhooksStore

  var body: some View {
    switch modal {
    case .newWebhook:
      WebhookSheet(name: name, store: store, trigger: nil)
    case .newAppTrigger:
      AppTriggerSheet(name: name, store: store)
    case .edit(let trigger):
      WebhookSheet(name: name, store: store, trigger: trigger)
    case .deliveries(let trigger):
      WebhookDeliveriesSheet(trigger: trigger, store: store)
    }
  }
}

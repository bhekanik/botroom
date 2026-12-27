import BotroomCore
import BotroomDesign
import SwiftUI

struct WebhookDeliveriesSheet: View {
  let trigger: WebhookTrigger
  let store: BotWebhooksStore

  private var deliveries: [WebhookDelivery] { store.deliveries[trigger.id] ?? [] }
  @State private var loading = false
  @State private var capturing = false
  @State private var replayingId: String?
  @State private var expandedId: String?
  @State private var copiedUrl = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  private var liveTrigger: WebhookTrigger {
    store.webhooks.first { $0.id == trigger.id } ?? trigger
  }

  private var listening: Bool { liveTrigger.isListening() }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          SheetTitle("\(liveTrigger.label) deliveries")
          Text("Inspect incoming deliveries, filter outcomes, and test payloads. Sensitive auth headers are redacted.")
            .font(Typography.meta)
            .foregroundStyle(Palette.muted)

          VStack(alignment: .leading, spacing: 8) {
            HStack {
              Text("Endpoint URL")
                .font(Typography.caption.weight(.semibold))
                .foregroundStyle(Palette.muted)
              Spacer(minLength: 8)
              ProfileAction(copiedUrl ? "Copied" : "Copy URL", identifier: "deliveries.copyUrl") {
                copyToPasteboard(liveTrigger.url)
                Haptics.play(.tap)
                copiedUrl = true
              }
            }
            Text(liveTrigger.url)
              .font(.system(.caption, design: .monospaced))
              .foregroundStyle(Palette.foreground)
              .textSelection(.enabled)

            if liveTrigger.runsAsYou {
              Button(action: toggleCapture) {
                Label(
                  capturing
                    ? "Updating…"
                    : listening ? "Stop listening for test event" : "Listen for test event (5 min)",
                  systemImage: "dot.radiowaves.left.and.right"
                )
                .font(Typography.meta.weight(.medium))
                .foregroundStyle(listening ? Palette.info : Palette.foreground)
              }
              .buttonStyle(.plain)
              .disabled(capturing)
              .padding(.top, 4)
              .accessibilityIdentifier("deliveries.testCapture")

              if listening {
                Text("Waiting for next signed request (captures without waking the bot).")
                  .font(Typography.caption)
                  .foregroundStyle(Palette.info)
              }
            }
          }
          .padding(12)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
          .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))

          if let problem {
            ProfileProblemText(problem)
          }

          if store.deliveries[trigger.id] == nil, problem == nil {
            ProgressView()
              .frame(maxWidth: .infinity, alignment: .center)
              .padding(.vertical, 24)
          } else if store.deliveries[trigger.id]?.isEmpty == true, problem == nil {
            Text("No deliveries recorded yet. Arm test mode or send a signed POST request to inspect a payload.")
              .font(Typography.meta)
              .foregroundStyle(Palette.muted)
              .frame(maxWidth: .infinity, alignment: .center)
              .padding(.vertical, 24)
              .accessibilityIdentifier("deliveries.empty")
          } else {
            VStack(spacing: 10) {
              ForEach(deliveries) { delivery in
                deliveryCard(delivery)
              }
            }
          }
        }
        .padding(16)
      }
      .background(Palette.background)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") { dismiss() }
            .accessibilityIdentifier("deliveries.close")
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Refresh") { Task { await load() } }
            .disabled(loading)
            .accessibilityIdentifier("deliveries.refresh")
        }
      }
    }
    #if os(macOS)
    .frame(width: 500, height: 600)
    #endif
    .task { await load() }
    .task(id: listening) {
      guard listening else { return }
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(3))
        if Task.isCancelled { break }
        await load()
      }
    }
  }

  private func deliveryCard(_ delivery: WebhookDelivery) -> some View {
    let isExpanded = expandedId == delivery.id
    return VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 8) {
        Text(delivery.status)
          .font(Typography.caption.weight(.semibold))
          .foregroundStyle(statusColor(delivery.status))
          .padding(.horizontal, 8)
          .padding(.vertical, 3)
          .background(statusColor(delivery.status).opacity(0.14), in: Capsule())

        Text(delivery.receivedDate.formatted(date: .abbreviated, time: .standard))
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
          .lineLimit(1)

        Spacer(minLength: 4)

        if liveTrigger.runsAsYou {
          ProfileAction(
            replayingId == delivery.id ? "Replaying…" : "Replay",
            color: Palette.muted,
            identifier: "deliveries.replay.\(delivery.id)"
          ) {
            replay(delivery)
          }
          .disabled(loading || replayingId != nil)
        }

        ProfileAction(
          isExpanded ? "Hide" : "Inspect",
          color: Palette.primary,
          identifier: "deliveries.inspect.\(delivery.id)"
        ) {
          expandedId = isExpanded ? nil : delivery.id
        }
      }

      if let reason = delivery.matchReason, !reason.isEmpty {
        Text("Note: \(reason)")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }
      if let err = delivery.error, !err.isEmpty {
        Text(err)
          .font(Typography.caption)
          .foregroundStyle(Palette.destructive)
      }

      if isExpanded {
        VStack(alignment: .leading, spacing: 6) {
          Text("Headers")
            .font(Typography.caption.weight(.semibold))
            .foregroundStyle(Palette.muted)
          Text(delivery.formattedHeaders)
            .font(.system(.caption2, design: .monospaced))
            .foregroundStyle(Palette.foreground)
            .textSelection(.enabled)
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.background, in: RoundedRectangle(cornerRadius: 8))

          Text("Payload")
            .font(Typography.caption.weight(.semibold))
            .foregroundStyle(Palette.muted)
          Text(delivery.payloadJson)
            .font(.system(.caption2, design: .monospaced))
            .foregroundStyle(Palette.foreground)
            .textSelection(.enabled)
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.background, in: RoundedRectangle(cornerRadius: 8))
        }
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
  }

  private func statusColor(_ status: String) -> Color {
    switch status {
    case "delivered", "quiet": Color.green
    case "failed": Palette.destructive
    case "test_captured": Palette.info
    default: Palette.muted
    }
  }

  private func load() async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    switch await store.loadDeliveries(for: liveTrigger.id) {
    case .success:
      problem = nil
    case .failed(let message):
      problem = message
    case .dropped:
      break
    }
  }

  private func toggleCapture() {
    capturing = true
    problem = nil
    let seconds = listening ? 0 : 300
    Task {
      let result = await store.setTestCapture(liveTrigger, durationSeconds: seconds)
      capturing = false
      switch result {
      case .success:
        Haptics.play(.tap)
        await load()
      case .failed(let message):
        problem = message
      case .dropped:
        break
      }
    }
  }

  private func replay(_ delivery: WebhookDelivery) {
    replayingId = delivery.id
    problem = nil
    Task {
      let result = await store.replayDelivery(triggerId: liveTrigger.id, deliveryId: delivery.id)
      replayingId = nil
      switch result {
      case .success:
        Haptics.play(.success)
        await load()
      case .failed(let message):
        problem = message
      case .dropped:
        break
      }
    }
  }
}

import BotroomCore
import BotroomDesign
import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI

struct WhatsAppSettingsView: View {
  let room: RoomStore
  @State private var preferredMode = "qr"
  @State private var editingRecipient = false
  @State private var recipientDraft = ""
  @State private var disconnecting = false
  @State private var copiedCode = false

  private var services: RoomServices { room.services }
  private var store: WhatsAppStore { services.whatsApp }
  private var page: ServicePage<WhatsAppSettings> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }
  private var mutating: Bool { page.pending != nil }

  var body: some View {
    Form {
      if let value = store.value {
        statusSection(value)
        if value.isPairing { pairingSection(value) }
        if value.connected {
          connectedSection(value)
          quickTipsSection()
        }
        if value.showsSetupForm {
          WhatsAppSetupFormSection(
            initialOwnerPhone: value.ownerPhone ?? "",
            initialBotPhone: value.botPhone ?? "",
            initialMode: preferredMode,
            storage: value.storage,
            submitting: page.pending == WhatsAppStore.Key.pair,
            onModeChange: { preferredMode = $0 },
            onPair: { owner, mode, bot in
              preferredMode = mode
              copiedCode = false
              Task { await store.pair(ownerPhone: owner, mode: mode, botPhone: bot) }
            }
          )
        }
      } else {
        Section("Your WhatsApp") {
          ServiceLoad(page: page, title: "WhatsApp", failed: "Couldn’t load your WhatsApp settings")
        }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    #if os(iOS)
    .scrollDismissesKeyboard(.interactively)
    #endif
    .navigationTitle("WhatsApp")
    .task { await page.watch() }
    .task { await services.tools.workspace.watch() }
    .task(id: store.value?.isTransient) {
      guard store.value?.isTransient == true else { return }
      while !Task.isCancelled && store.value?.isTransient == true {
        try? await Task.sleep(for: .seconds(2))
        guard !Task.isCancelled else { break }
        await page.refresh()
      }
    }
    .task(id: copiedCode) {
      guard copiedCode else { return }
      try? await Task.sleep(for: .seconds(2))
      guard !Task.isCancelled else { return }
      copiedCode = false
    }
    .onAppear {
      if let mode = store.value?.pairingMode, mode == "code" || mode == "qr" {
        preferredMode = mode
      }
      if !editingRecipient, let savedOwner = store.value?.ownerPhone {
        recipientDraft = savedOwner
      }
    }
    .onChange(of: store.value?.ownerPhone) { _, savedOwner in
      if !editingRecipient, let savedOwner { recipientDraft = savedOwner }
    }
    .onDisappear { store.clearTestNotice() }
    .alert("Disconnect WhatsApp?", isPresented: $disconnecting) {
      Button("Keep connected", role: .cancel) {}
      Button("Disconnect", role: .destructive) { Task { await store.disconnect() } }
    } message: {
      Text("Botroom will unlink this device and delete the saved WhatsApp keys. Bots will stop sending WhatsApp messages until you pair again.")
    }
  }

  private func statusSection(_ value: WhatsAppSettings) -> some View {
    Section {
      ServiceRow(title: value.heading, tone: value.tone, status: value.summary)
        .accessibilityIdentifier("settings.whatsapp.status")
      if let warning = value.connectionWarning {
        Label(warning, systemImage: "exclamationmark.triangle.fill")
          .font(.footnote)
          .foregroundStyle(Palette.destructive)
          .accessibilityIdentifier("settings.whatsapp.warning")
      }
      statusActions(value)
      if let sent = store.testSentMessage {
        Label(sent, systemImage: "checkmark.circle.fill")
          .font(.footnote)
          .foregroundStyle(Palette.foreground)
          .accessibilityIdentifier("settings.whatsapp.testSent")
      }
      ServiceOutcome(
        page: page,
        keys: [
          WhatsAppStore.Key.pair,
          WhatsAppStore.Key.recipient,
          WhatsAppStore.Key.defaultBot,
          WhatsAppStore.Key.voiceReplies,
          WhatsAppStore.Key.followUps,
          WhatsAppStore.Key.test,
          WhatsAppStore.Key.disconnect,
        ]
      )
    } header: {
      Text("Your WhatsApp")
    } footer: {
      VStack(alignment: .leading, spacing: 4) {
        ServiceStorageNotice(workspace: services.workspace, available: value.storage, what: "the WhatsApp keys")
        ModelsFootnote(lines: [.init(text: "Register a dedicated mobile number in WhatsApp Business on your phone, then link it here under Linked Devices. Bots message only your personal WhatsApp number. Messages from other numbers and group chats are ignored.")])
      }
    }
  }

  @ViewBuilder
  private func statusActions(_ value: WhatsAppSettings) -> some View {
    if value.connected {
      ServiceActions {
        Button(page.pending == WhatsAppStore.Key.test ? "Sending…" : "Send test") {
          Task { await store.sendTest() }
        }
        .disabled(!idle)
        .accessibilityIdentifier("settings.whatsapp.test")
        Button("Disconnect", role: .destructive) { disconnecting = true }
          .disabled(mutating)
          .accessibilityIdentifier("settings.whatsapp.disconnect")
      }
    } else if value.isPairing {
      ServiceActions {
        Button(Copy.cancel) { Task { await store.disconnect(logout: false) } }
          .disabled(mutating)
          .accessibilityIdentifier("settings.whatsapp.cancelPairing")
      }
    } else if value.isConnecting {
      ServiceActions {
        Button("Disconnect", role: .destructive) { disconnecting = true }
          .disabled(mutating)
          .accessibilityIdentifier("settings.whatsapp.disconnect")
      }
    }
  }

  private func pairingSection(_ value: WhatsAppSettings) -> some View {
    let isCodeMode = value.pairingMode == "code" || value.formattedPairingCode != nil
    return Section(isCodeMode ? "Enter pairing code" : "Scan with your bot’s WhatsApp") {
      if isCodeMode {
        VStack(alignment: .leading, spacing: 10) {
          if let code = value.formattedPairingCode, let rawCode = value.rawPairingCode {
            Text(code)
              .font(.title2.monospaced().weight(.semibold))
              .tracking(2)
              .textSelection(.enabled)
              .padding(.horizontal, 14)
              .padding(.vertical, 10)
              .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
              .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.input.opacity(0.6)) }
              .accessibilityIdentifier("settings.whatsapp.pairingCode")
            ServiceActions {
              Button(copiedCode ? "Copied" : "Copy pairing code") {
                if MessagePasteboard.copy(rawCode) {
                  Haptics.play(.copy)
                  copiedCode = true
                }
              }
              .accessibilityIdentifier("settings.whatsapp.copyCode")
            }
          } else {
            HStack(spacing: 8) {
              ProgressView()
              Text("Requesting 8-character pairing code…")
                .font(.footnote)
                .foregroundStyle(Palette.muted)
            }
            .accessibilityIdentifier("settings.whatsapp.codePending")
          }
          ServiceSteps(steps: [
            "Open WhatsApp or WhatsApp Business on the phone with your bot number.",
            "Go to Settings, then Linked Devices, then Link a Device.",
            "Tap Link with phone number instead and enter the 8-character code above.",
          ])
          Text("Pairing codes expire after about 60 seconds.")
            .font(.footnote)
            .foregroundStyle(Palette.muted)
          Button("Scan QR code instead") {
            preferredMode = "qr"
            copiedCode = false
            if let owner = value.ownerPhone, !owner.isEmpty {
              Task { await store.pair(ownerPhone: owner, mode: "qr") }
            } else {
              Task { await store.disconnect(logout: false) }
            }
          }
          .disabled(mutating)
          .buttonStyle(ServiceButtonStyle())
          .accessibilityIdentifier("settings.whatsapp.switchToQr")
        }
        .padding(.vertical, 4)
      } else {
        VStack(alignment: .leading, spacing: 12) {
          WhatsAppQrCodeView(payload: value.qr)
          ServiceSteps(steps: [
            "Open WhatsApp or WhatsApp Business on the phone holding your bot number.",
            "Open Settings, then Linked Devices, then tap Link a Device.",
            "Point the camera at this QR code. It refreshes automatically if it expires.",
          ])
          Button("Use 8-character code instead") {
            preferredMode = "code"
            Task { await store.disconnect(logout: false) }
          }
          .disabled(mutating)
          .buttonStyle(ServiceButtonStyle())
          .accessibilityIdentifier("settings.whatsapp.switchToCode")
        }
        .padding(.vertical, 4)
      }
    }
  }

  private func connectedSection(_ value: WhatsAppSettings) -> some View {
    let validDefaultBotId: String = {
      guard let id = value.defaultBotId, room.rosterBots.contains(where: { $0.id == id }) else {
        return ""
      }
      return id
    }()
    let missingSavedBot = value.defaultBotId != nil && validDefaultBotId.isEmpty

    return Section("Messaging") {
      if editingRecipient {
        ServiceTextField(
          label: "Your WhatsApp number",
          text: $recipientDraft,
          placeholder: "+447700900123",
          hint: "Bots can send messages only to this number.",
          limit: 40,
          mono: true,
          id: "whatsapp.recipient",
          phone: true,
          autofillPhone: false
        )
        .disabled(page.pending == WhatsAppStore.Key.recipient)
        ServiceActions {
          Button(page.pending == WhatsAppStore.Key.recipient ? "Saving…" : "Save") {
            Task {
              if await store.updateRecipient(recipientDraft) { editingRecipient = false }
            }
          }
          .disabled(mutating || recipientDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          .accessibilityIdentifier("settings.whatsapp.saveRecipient")
          Button(Copy.cancel) {
            recipientDraft = value.ownerPhone ?? ""
            editingRecipient = false
          }
          .disabled(page.pending == WhatsAppStore.Key.recipient)
          .accessibilityIdentifier("settings.whatsapp.cancelRecipient")
        }
      } else {
        HStack(alignment: .firstTextBaseline) {
          ServiceWords(title: "Your WhatsApp number", help: "Bots can send messages only to this number.")
          Spacer(minLength: 12)
          Text(value.ownerPhone ?? "Not set")
            .font(.footnote.monospaced())
            .foregroundStyle(Palette.muted)
        }
        ServiceActions {
          Button("Change number") {
            recipientDraft = value.ownerPhone ?? ""
            editingRecipient = true
          }
          .disabled(mutating)
          .accessibilityIdentifier("settings.whatsapp.changeRecipient")
        }
      }

      Picker(
        "Default bot for messages",
        selection: Binding(
          get: { validDefaultBotId },
          set: { chosen in Task { await store.updateDefaultBot(chosen.isEmpty ? nil : chosen) } }
        )
      ) {
        Text("Last active bot").tag("")
        ForEach(room.rosterBots) { bot in
          Text(bot.name).tag(bot.id)
        }
      }
      .pickerStyle(.menu)
      .disabled(mutating)
      .accessibilityIdentifier("settings.whatsapp.defaultBot")

      Text(
        missingSavedBot
          ? "Your previously chosen bot is no longer available. Plain messages fall back to your last active bot."
          : "Used when you message WhatsApp without replying to a bot or starting with @BotName."
      )
      .font(.footnote)
      .foregroundStyle(Palette.muted)

      if let voiceReplies = value.voiceReplies {
        Picker(
          "Voice replies",
          selection: Binding(
            get: { voiceReplies },
            set: { chosen in Task { await store.updateVoiceReplies(chosen) } }
          )
        ) {
          Text("When I send a voice note").tag("auto")
          Text("Always").tag("always")
          Text("Never").tag("never")
        }
        .pickerStyle(.menu)
        .disabled(mutating)
        .accessibilityIdentifier("settings.whatsapp.voiceReplies")

        Text("Tables, code and very long answers still arrive as text.")
          .font(.footnote)
          .foregroundStyle(Palette.muted)
      }

      if let followUps = value.followUps {
        Toggle(
          "Send later updates",
          isOn: Binding(
            get: { followUps },
            set: { enabled in Task { await store.updateFollowUps(enabled) } }
          )
        )
        .disabled(mutating)
        .accessibilityIdentifier("settings.whatsapp.followUps")

        Text("Reminders, scheduled results and follow-ups from bots you talk to on WhatsApp arrive there too.")
          .font(.footnote)
          .foregroundStyle(Palette.muted)
      }

      if value.lastConnectedDate != nil || value.lastMessageDate != nil {
        VStack(alignment: .leading, spacing: 4) {
          if let connectedAt = value.lastConnectedDate {
            HStack {
              Text("Last connected").foregroundStyle(Palette.muted)
              Spacer()
              Text(connectedAt, format: .dateTime.month(.abbreviated).day().hour().minute())
                .foregroundStyle(Palette.muted)
            }
            .font(.footnote)
          }
          if let messageAt = value.lastMessageDate {
            HStack {
              Text("Last message").foregroundStyle(Palette.muted)
              Spacer()
              Text(messageAt, format: .dateTime.month(.abbreviated).day().hour().minute())
                .foregroundStyle(Palette.muted)
            }
            .font(.footnote)
          }
        }
        .accessibilityIdentifier("settings.whatsapp.health")
      }
    }
  }

  private func quickTipsSection() -> some View {
    Section("Using WhatsApp") {
      VStack(alignment: .leading, spacing: 6) {
        Text("• Start with @BotName or swipe-reply to talk to a specific bot.")
        Text("• Send voice notes, photos, or documents straight from WhatsApp.")
        Text("• Reply approve or deny when a bot asks for confirmation.")
        Text("• Send /help to see quick controls such as /stop, /pending, /voice and /updates.")
      }
      .font(.footnote)
      .foregroundStyle(Palette.muted)
      .fixedSize(horizontal: false, vertical: true)
    }
  }
}

private struct WhatsAppSetupFormSection: View {
  let initialOwnerPhone: String
  let initialBotPhone: String
  let initialMode: String
  let storage: Bool
  let submitting: Bool
  let onModeChange: (String) -> Void
  let onPair: (String, String, String?) -> Void

  @State private var ownerPhone = ""
  @State private var botPhone = ""
  @State private var pairingMode = "qr"
  @State private var seeded = false
  @FocusState private var focused: Field?

  private enum Field: Hashable { case owner, bot }

  private var sameNumber: Bool {
    guard pairingMode == "code" else { return false }
    let ownerDigits = ownerPhone.filter(\.isNumber)
    let botDigits = botPhone.filter(\.isNumber)
    return ownerDigits.count >= 8 && ownerDigits == botDigits
  }

  private var canStartPairing: Bool {
    guard !submitting, storage, !sameNumber else { return false }
    let hasOwner = !ownerPhone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    if pairingMode == "code" {
      return hasOwner && !botPhone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    return hasOwner
  }

  var body: some View {
    Section("Link WhatsApp") {
      ServiceTextField(
        label: "Your WhatsApp number",
        text: $ownerPhone,
        placeholder: "+447700900123",
        hint: "Include the country code. Bots can send WhatsApp messages only to this number.",
        limit: 40,
        mono: true,
        id: "whatsapp.ownerPhone",
        phone: true,
        autofillPhone: false
      )
      .focused($focused, equals: .owner)
      .disabled(submitting || !storage)

      Picker("Pairing method", selection: $pairingMode) {
        Text("Scan QR code").tag("qr")
        Text("8-character code").tag("code")
      }
      .pickerStyle(.segmented)
      .disabled(submitting || !storage)
      .accessibilityIdentifier("settings.whatsapp.mode")
      .onChange(of: pairingMode) { _, next in onModeChange(next) }

      if pairingMode == "code" {
        ServiceTextField(
          label: "Bot WhatsApp number",
          text: $botPhone,
          placeholder: "+447700900456",
          hint: sameNumber
            ? "Use a separate dedicated number for your bots, not your personal WhatsApp number."
            : "The dedicated number already registered in WhatsApp or WhatsApp Business.",
          limit: 40,
          mono: true,
          id: "whatsapp.botPhone",
          phone: true,
          autofillPhone: false
        )
        .focused($focused, equals: .bot)
        .disabled(submitting || !storage)
      }

      Button(submitting ? "Starting…" : "Connect WhatsApp") {
        focused = nil
        onPair(ownerPhone, pairingMode, pairingMode == "code" ? botPhone : nil)
      }
      .buttonStyle(ServiceButtonStyle())
      .disabled(!canStartPairing)
      .accessibilityIdentifier("settings.whatsapp.connect")
    }
    .onAppear {
      guard !seeded else { return }
      seeded = true
      if ownerPhone.isEmpty { ownerPhone = initialOwnerPhone }
      if botPhone.isEmpty { botPhone = initialBotPhone }
      pairingMode = initialMode
    }
    .onChange(of: initialMode) { _, next in
      if pairingMode != next { pairingMode = next }
    }
    #if os(iOS)
    .toolbar {
      ToolbarItemGroup(placement: .keyboard) {
        Spacer()
        Button("Done") { focused = nil }
      }
    }
    #endif
  }
}

private struct WhatsAppQrCodeView: View {
  let payload: String?
  @State private var image: CGImage?

  var body: some View {
    Group {
      if let image {
        Image(decorative: image, scale: 1)
          .interpolation(.none)
          .resizable()
          .aspectRatio(contentMode: .fit)
          .frame(width: 196, height: 196)
          .padding(12)
          .background(Color.white, in: RoundedRectangle(cornerRadius: 12))
          .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.input.opacity(0.6)) }
          .accessibilityElement(children: .ignore)
          .accessibilityAddTraits(.isImage)
          .accessibilityLabel("WhatsApp device pairing QR code")
          .accessibilityIdentifier("settings.whatsapp.qr")
      } else {
        VStack(spacing: 8) {
          ProgressView()
          Text("Waiting for QR code…")
            .font(.footnote)
            .foregroundStyle(Palette.muted)
        }
        .frame(width: 220, height: 220)
        .background(Palette.background, in: RoundedRectangle(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.input.opacity(0.6)) }
        .accessibilityIdentifier("settings.whatsapp.qrPending")
      }
    }
    .frame(maxWidth: .infinity, alignment: .center)
    .task(id: payload) {
      image = payload.flatMap(WhatsAppQrRenderer.render)
    }
  }
}

@MainActor
private enum WhatsAppQrRenderer {
  private static let context = CIContext()

  static func render(_ value: String) -> CGImage? {
    guard !value.isEmpty else { return nil }
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(value.utf8)
    filter.correctionLevel = "M"
    guard let output = filter.outputImage else { return nil }
    return context.createCGImage(output, from: output.extent)
  }
}

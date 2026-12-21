import BotroomCore
import BotroomDesign
import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI

struct WhatsAppSettingsView: View {
  let room: RoomStore
  @State private var ownerPhone = ""
  @State private var botPhone = ""
  @State private var pairingMode = "qr"
  @State private var editingRecipient = false
  @State private var recipientDraft = ""
  @State private var disconnecting = false
  @State private var copiedCode = false

  private var services: RoomServices { room.services }
  private var store: WhatsAppStore { services.whatsApp }
  private var page: ServicePage<WhatsAppSettings> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let value = store.value {
        statusSection(value)
        if value.isPairing { pairingSection(value) }
        if value.connected { connectedSection(value) }
        if value.showsSetupForm { setupSection(value) }
      } else {
        Section("Your WhatsApp") {
          ServiceLoad(page: page, title: "WhatsApp", failed: "Couldn’t load your WhatsApp settings")
        }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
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
    .onAppear { syncDrafts(store.value) }
    .onChange(of: store.value) { _, next in syncDrafts(next) }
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
          WhatsAppStore.Key.test,
          WhatsAppStore.Key.disconnect,
        ]
      )
    } header: {
      Text("Your WhatsApp")
    } footer: {
      VStack(alignment: .leading, spacing: 4) {
        ServiceStorageNotice(workspace: services.workspace, available: value.storage, what: "the WhatsApp keys")
        ModelsFootnote(lines: [.init(text: "Register a dedicated mobile number in WhatsApp Business on your phone, then link it here under Linked Devices. Bots message only your personal WhatsApp number, and you can reply to any bot message or start a message with @BotName to talk to a specific bot. Messages from other numbers are ignored.")])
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
          .disabled(!idle)
          .accessibilityIdentifier("settings.whatsapp.disconnect")
      }
    } else if value.isPairing {
      ServiceActions {
        Button(Copy.cancel) { Task { await store.disconnect() } }
          .disabled(!idle)
          .accessibilityIdentifier("settings.whatsapp.cancelPairing")
      }
    } else if value.isConnecting {
      ServiceActions {
        Button("Disconnect", role: .destructive) { disconnecting = true }
          .disabled(!idle)
          .accessibilityIdentifier("settings.whatsapp.disconnect")
      }
    }
  }

  private func pairingSection(_ value: WhatsAppSettings) -> some View {
    Section(value.formattedPairingCode != nil ? "Enter pairing code" : "Scan with your bot’s WhatsApp") {
      if let code = value.formattedPairingCode {
        VStack(alignment: .leading, spacing: 10) {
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
              if MessagePasteboard.copy(code) {
                Haptics.play(.copy)
                copiedCode = true
              }
            }
            .accessibilityIdentifier("settings.whatsapp.copyCode")
          }
          ServiceSteps(steps: [
            "Open WhatsApp or WhatsApp Business on the phone with your bot number.",
            "Go to Settings, then Linked Devices, then Link a Device.",
            "Tap Link with phone number instead and enter the 8-character code above.",
          ])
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
        }
        .padding(.vertical, 4)
      }
    }
  }

  private func connectedSection(_ value: WhatsAppSettings) -> some View {
    Section("Messaging") {
      if editingRecipient {
        ServiceTextField(
          label: "Your WhatsApp number",
          text: $recipientDraft,
          placeholder: "+447700900123",
          hint: "Bots can send messages only to this number.",
          limit: 40,
          mono: true,
          id: "whatsapp.recipient",
          phone: true
        )
        .disabled(page.pending == WhatsAppStore.Key.recipient)
        ServiceActions {
          Button(page.pending == WhatsAppStore.Key.recipient ? "Saving…" : "Save") {
            Task {
              if await store.updateRecipient(recipientDraft) { editingRecipient = false }
            }
          }
          .disabled(!idle || recipientDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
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
          .disabled(!idle)
          .accessibilityIdentifier("settings.whatsapp.changeRecipient")
        }
      }

      Picker(
        "Default bot for messages",
        selection: Binding(
          get: { value.defaultBotId ?? "" },
          set: { chosen in Task { await store.updateDefaultBot(chosen.isEmpty ? nil : chosen) } }
        )
      ) {
        Text("Last active bot").tag("")
        ForEach(room.rosterBots) { bot in
          Text(bot.name).tag(bot.id)
        }
      }
      .pickerStyle(.menu)
      .disabled(!idle)
      .accessibilityIdentifier("settings.whatsapp.defaultBot")

      Text("Used when you message WhatsApp without replying to a bot or starting with @BotName.")
        .font(.footnote)
        .foregroundStyle(Palette.muted)
    }
  }

  private func setupSection(_ value: WhatsAppSettings) -> some View {
    Section("Link WhatsApp") {
      ServiceTextField(
        label: "Your WhatsApp number",
        text: $ownerPhone,
        placeholder: "+447700900123",
        hint: "Include the country code. Bots can send WhatsApp messages only to this number.",
        limit: 40,
        mono: true,
        id: "whatsapp.ownerPhone",
          phone: true
      )
      .disabled(!idle || !value.storage)

      Picker("Pairing method", selection: $pairingMode) {
        Text("Scan QR code").tag("qr")
        Text("8-character code").tag("code")
      }
      .pickerStyle(.segmented)
      .disabled(!idle || !value.storage)
      .accessibilityIdentifier("settings.whatsapp.mode")

      if pairingMode == "code" {
        ServiceTextField(
          label: "Bot WhatsApp number",
          text: $botPhone,
          placeholder: "+447700900456",
          hint: "The dedicated number already registered in WhatsApp or WhatsApp Business.",
          limit: 40,
          mono: true,
          id: "whatsapp.botPhone",
          phone: true
        )
        .disabled(!idle || !value.storage)
      }

      ServiceActions {
        Button(page.pending == WhatsAppStore.Key.pair ? "Starting…" : "Connect WhatsApp") {
          copiedCode = false
          Task {
            await store.pair(
              ownerPhone: ownerPhone,
              mode: pairingMode,
              botPhone: pairingMode == "code" ? botPhone : nil
            )
          }
        }
        .disabled(!canStartPairing(value))
        .accessibilityIdentifier("settings.whatsapp.connect")
      }
    }
  }

  private func canStartPairing(_ value: WhatsAppSettings) -> Bool {
    guard idle, value.storage else { return false }
    let hasOwner = !ownerPhone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    if pairingMode == "code" {
      return hasOwner && !botPhone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    return hasOwner
  }

  private func syncDrafts(_ next: WhatsAppSettings?) {
    guard let next else { return }
    if ownerPhone.isEmpty, let savedOwner = next.ownerPhone { ownerPhone = savedOwner }
    if botPhone.isEmpty, let savedBot = next.botPhone { botPhone = savedBot }
    if !editingRecipient, let savedOwner = next.ownerPhone { recipientDraft = savedOwner }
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

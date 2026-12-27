import BotroomContract
import BotroomCore
import BotroomDesign
import SwiftUI

public struct PhoneSettingsView: View {
  let room: RoomStore
  @State private var settings: Components.Schemas.OutboundPhoneSettings?
  @State private var numbers: [Components.Schemas.OutboundPhoneNumber]?
  @State private var calls: [Components.Schemas.OutboundCallRecord]?
  @State private var loadingNumbers = false
  @State private var loadingCalls = false
  @State private var disconnecting = false
  @State private var listener = OutboundLiveListenPlayer()
  @State private var loading = true
  @State private var busy = false
  @State private var errorMessage: String?
  @State private var notice: String?
  @State private var keys: [String: String] = [:]
  @State private var transferNumber = ""
  @State private var disclosurePrefix = ""
  @State private var voiceId = ""
  @State private var signUpEmail = ""
  @State private var verificationId: String?
  @State private var otpCode = ""
  @State private var whisperCallId: String?
  @State private var instructions: [String: String] = [:]

  public init(room: RoomStore) {
    self.room = room
  }

  private func providerName(_ id: String) -> String {
    switch id {
    case "vapi": "Vapi"
    case "agentphone": "AgentPhone"
    case "twilio": "Twilio Direct"
    default: id
    }
  }

  public var body: some View {
    Form {
      if let errorMessage {
        Section {
          Text(errorMessage)
            .font(Typography.caption)
            .foregroundStyle(Palette.destructive)
        }
      }
      if let notice {
        Section {
          Text(notice)
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
        }
      }
      if loading && settings == nil {
        Section {
          HStack(spacing: 10) {
            ProgressView()
            Text("Loading outbound phone settings…")
              .font(Typography.meta)
              .foregroundStyle(Palette.muted)
          }
        }
      } else if let settings {
        Section("Provider") {
          Picker(
            "Active provider",
            selection: Binding(
              get: { settings.provider },
              set: { next in Task { await switchProvider(next) } }
            )
          ) {
            Text("Vapi").tag("vapi")
            Text("AgentPhone").tag("agentphone")
            Text("Twilio Direct (unavailable)").tag("twilio").disabled(true)
          }
          if settings.provider == "twilio" {
            Text("Botroom can’t place calls through Twilio Direct. Select AgentPhone or Vapi.")
          }
          if let caller = settings.phoneNumber, !caller.isEmpty {
            LabeledContent("Caller ID", value: caller)
          }
          if settings.connected && !settings.readable && settings.provider != "twilio" {
            ProfileProblemText("Botroom can’t read the saved key. Enter it again to reconnect.")
          }
          LabeledContent("Status", value: settings.connected ? "Saved key (••••\(settings.keyLast4 ?? ""))" : "Not connected")
          if settings.connected {
            Button("Disconnect \(providerName(settings.provider))", role: .destructive) {
              disconnecting = true
            }
          }
        }

        if settings.provider == "agentphone" || settings.provider == "vapi" {
          Section("Connect with API key") {
            SecureField(
              settings.provider == "vapi" ? "Vapi Private API key" : "API key (sk_live_...)",
              text: Binding(get: { keys[settings.provider] ?? "" }, set: { keys[settings.provider] = $0 })
            )
            Button("Save API key") {
              Task { await saveKey() }
            }
            .disabled(busy || keys[settings.provider, default: ""].trimmingCharacters(in: .whitespacesAndNewlines).count < 8)
          }
        }

        if settings.provider == "vapi" && settings.connected && settings.readable {
          Section("Vapi caller ID") {
            if loadingNumbers && numbers == nil {
              ProgressView("Loading numbers…")
            } else if numbers == nil {
              ProfileProblemText("Couldn’t load your Vapi numbers.")
            } else if let numbers, numbers.isEmpty {
              Text("Import a Twilio/Telnyx number or add a Vapi number in dashboard.vapi.ai, then refresh.")
                .font(Typography.caption)
                .foregroundStyle(Palette.muted)
            } else if let numbers {
              ForEach(numbers, id: \.id) { item in
                Button {
                  Task { await selectNumber(item) }
                } label: {
                  HStack {
                    VStack(alignment: .leading, spacing: 2) {
                      Text(item.number)
                        .font(Typography.name)
                      if let label = item.label {
                        Text(label)
                          .font(Typography.caption)
                          .foregroundStyle(Palette.muted)
                      }
                    }
                    Spacer()
                    if settings.phoneNumberId == item.id {
                      Image(systemName: "checkmark")
                        .foregroundStyle(.tint)
                    }
                  }
                }
              }
            }
            TextField("Voice override (e.g. openai:shimmer)", text: $voiceId)
            Button(numbers == nil ? "Try again" : "Refresh numbers") {
              Task { await reloadNumbers() }
            }
          }
        }

        if settings.provider == "agentphone" && !settings.connected {
          Section("Get an AgentPhone number") {
            if verificationId == nil {
              TextField("Your email", text: $signUpEmail)
              Button("Send 6-digit code") {
                Task { await startSignUp() }
              }
              .disabled(busy || signUpEmail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            } else {
              TextField("6-digit verification code", text: $otpCode)
              Button("Verify & activate") {
                Task { await verifySignUp() }
              }
              .disabled(busy || otpCode.trimmingCharacters(in: .whitespacesAndNewlines).count < 4)
              Button("Start over", role: .cancel) {
                verificationId = nil
                otpCode = ""
              }
            }
          }
        }

        Section("Handoff & disclosure") {
          TextField("Mobile for transfers, including country code", text: $transferNumber)
          TextField("AI disclosure line", text: $disclosurePrefix)
          Button("Save preferences") {
            Task { await savePreferences() }
          }
        }

        if (loading || loadingCalls) && calls == nil {
          ProgressView("Loading calls…")
        } else if calls == nil {
          Section("Active & recent outbound calls") {
            ProfileProblemText("Couldn’t load your calls.")
            Button("Try again") { Task { await reloadCalls() } }
          }
        } else if let calls, !calls.isEmpty {
          Section("Active & recent outbound calls") {
            ForEach(calls, id: \.id) { call in
              callRow(call)
            }
          }
        }

        Section {
          Text("Each call needs your approval. Check who your bot will call, why, and what it can share or agree to. Botroom blocks emergency and premium-rate numbers.")
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
        }
      } else {
        Section {
          ProfileProblemText("Couldn’t load phone settings.")
          Button("Try again") { Task { await reload() } }
        }
      }
    }
    #if os(macOS)
    .formStyle(.grouped)
    #endif
    .disabled(busy || loading || loadingNumbers || loadingCalls)
    .sheet(isPresented: $disconnecting) {
      if let provider = settings?.provider {
        ConfirmSheet(
          title: "Disconnect \(providerName(provider))?",
          message: "Botroom removes your saved \(providerName(provider)) key. Your bots will lose access to this provider.",
          confirm: "Disconnect", cancel: "Keep key"
        ) {
          await removeKey(provider)
        }
      }
    }
    .navigationTitle("Outbound phone")
    .task { await reload() }
    .onDisappear { listener.stop() }
  }

  @ViewBuilder
  private func callActionButtons(_ call: Components.Schemas.OutboundCallRecord, listening: Bool) -> some View {
    if call.listenReady || listening {
      Button(listening ? "Stop listening" : "Listen live") {
        if let req = room.outboundCallListenRequest(id: call.id) {
          listener.toggle(callId: call.id, request: req)
        }
      }
      .buttonStyle(.borderedProminent)
    }
    if call.takeoverReady {
      Button("Take over") {
        Task { await sendControl(call.id, action: "transfer") }
      }
      .buttonStyle(.bordered)
      Button("Whisper") {
        whisperCallId = whisperCallId == call.id ? nil : call.id
      }
      .buttonStyle(.bordered)
      Button("Hang up", role: .destructive) {
        Task { await sendControl(call.id, action: "hangup") }
      }
      .buttonStyle(.bordered)
    }
  }

  @ViewBuilder
  private func callRow(_ call: Components.Schemas.OutboundCallRecord) -> some View {
    let active = call.status == "dialing" || call.status == "in_progress"
    let listening = listener.activeCallId == call.id
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(call.calleeName)
          .font(Typography.name)
        Spacer()
        Text(listening ? (listener.statusText ?? "Listening") : call.status)
          .font(Typography.caption)
          .foregroundStyle(active ? Palette.foreground : Palette.muted)
      }
      Text(call.toNumber)
        .font(Typography.caption)
        .foregroundStyle(Palette.muted)
      Text(call.goal)
        .font(Typography.meta)
        .lineLimit(2)
      if active {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 8) {
            callActionButtons(call, listening: listening)
          }
          VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
              if call.listenReady || listening {
                Button(listening ? "Stop listening" : "Listen live") {
                  if let req = room.outboundCallListenRequest(id: call.id) {
                    listener.toggle(callId: call.id, request: req)
                  }
                }
                .buttonStyle(.borderedProminent)
              }
              if call.takeoverReady {
                Button("Take over") {
                  Task { await sendControl(call.id, action: "transfer") }
                }
                .buttonStyle(.bordered)
              }
            }
            if call.takeoverReady {
              HStack(spacing: 8) {
                Button("Whisper") {
                  whisperCallId = whisperCallId == call.id ? nil : call.id
                }
                .buttonStyle(.bordered)
                Button("Hang up", role: .destructive) {
                  Task { await sendControl(call.id, action: "hangup") }
                }
                .buttonStyle(.bordered)
              }
            }
          }
        }
        if whisperCallId == call.id {
          HStack {
            TextField(
              "Silent instruction for your bot…",
              text: Binding(get: { instructions[call.id] ?? "" }, set: { instructions[call.id] = $0 })
            )
            Button("Send") {
              let msg = instructions[call.id, default: ""].trimmingCharacters(in: .whitespacesAndNewlines)
              guard !msg.isEmpty else { return }
              Task {
                await sendControl(call.id, action: "steer", message: msg)
              }
            }
            .disabled(busy || instructions[call.id, default: ""].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }
      }
    }
    .padding(.vertical, 4)
  }

  private func hydrate(_ next: Components.Schemas.OutboundPhoneSettings, resetFields: Bool = false) {
    if settings == nil || resetFields {
      transferNumber = next.transferNumber ?? ""
      disclosurePrefix = next.disclosurePrefix
      voiceId = next.voiceId ?? ""
    }
    if settings?.provider != next.provider || !next.connected || !next.readable { numbers = nil }
    settings = next
  }

  private func reloadNumbers() async {
    loadingNumbers = true
    numbers = await room.loadOutboundPhoneNumbers()
    loadingNumbers = false
  }

  private func reloadCalls() async {
    loadingCalls = true
    calls = await room.loadOutboundCalls()
    loadingCalls = false
  }

  private func reload() async {
    loading = true
    defer { loading = false }
    guard let loaded = await room.loadOutboundPhoneSettings() else { return }
    hydrate(loaded)
    async let history: Void = reloadCalls()
    if loaded.provider == "vapi" && loaded.connected && loaded.readable {
      await reloadNumbers()
    }
    await history
  }

  private func switchProvider(_ provider: String) async {
    guard !busy, provider == "agentphone" || provider == "vapi" else { return }
    busy = true
    errorMessage = nil
    notice = nil
    defer { busy = false }
    switch await room.updateOutboundPhoneSettings(provider: provider) {
    case .success(let updated):
      hydrate(updated)
      if updated.provider == "vapi" && updated.connected && updated.readable { await reloadNumbers() }
      notice = "Provider updated."
    case .failure:
      errorMessage = "Couldn't switch provider right now."
    }
  }

  private func selectNumber(_ item: Components.Schemas.OutboundPhoneNumber) async {
    busy = true
    errorMessage = nil
    notice = nil
    defer { busy = false }
    switch await room.updateOutboundPhoneSettings(phoneNumber: item.number, phoneNumberId: item.id) {
    case .success(let updated):
      hydrate(updated)
      notice = "Caller ID set to \(item.number)."
    case .failure:
      errorMessage = "Couldn't update caller ID."
    }
  }

  private func saveKey() async {
    busy = true
    errorMessage = nil
    notice = nil
    defer { busy = false }
    guard let provider = settings?.provider else { return }
    switch await room.setOutboundPhoneKey(provider: provider, apiKey: keys[provider, default: ""].trimmingCharacters(in: .whitespacesAndNewlines)) {
    case .success(let updated):
      hydrate(updated)
      keys[provider] = nil
      if updated.provider == "vapi" {
        numbers = nil
        await reloadNumbers()
      }
      notice = "API key saved."
    case .failure:
      errorMessage = "Couldn't save that API key. Check it and try again."
    }
  }

  private func removeKey(_ provider: String) async -> ChangeOutcome {
    guard provider == settings?.provider else { return .refused("The provider changed. Check your selection.") }
    busy = true
    errorMessage = nil
    notice = nil
    defer { busy = false }
    switch await room.removeOutboundPhoneKey(provider: provider) {
    case .success(let updated):
      hydrate(updated)
      numbers = nil
      notice = "Disconnected."
      return .done
    case .failure:
      return .refused("Couldn’t disconnect right now. Try again.")
    }
  }

  private func startSignUp() async {
    busy = true
    errorMessage = nil
    notice = nil
    defer { busy = false }
    switch await room.startAgentPhoneSignUp(email: signUpEmail.trimmingCharacters(in: .whitespacesAndNewlines)) {
    case .success(let receipt):
      verificationId = receipt.verificationId
      notice = receipt.message
    case .failure:
      errorMessage = "Couldn't start AgentPhone signup. If you already have an account, paste your API key above."
    }
  }

  private func verifySignUp() async {
    guard let verificationId else { return }
    busy = true
    errorMessage = nil
    notice = nil
    defer { busy = false }
    switch await room.verifyAgentPhoneSignUp(
      verificationId: verificationId,
      otpCode: otpCode.trimmingCharacters(in: .whitespacesAndNewlines)
    ) {
    case .success(let updated):
      hydrate(updated)
      self.verificationId = nil
      otpCode = ""
      notice = "Starter number provisioned and active."
    case .failure:
      errorMessage = "Verification failed. Double-check the 6-digit code."
    }
  }

  private func savePreferences() async {
    busy = true
    errorMessage = nil
    notice = nil
    defer { busy = false }
    switch await room.updateOutboundPhoneSettings(
      transferNumber: transferNumber.trimmingCharacters(in: .whitespacesAndNewlines),
      disclosurePrefix: disclosurePrefix.trimmingCharacters(in: .whitespacesAndNewlines),
      voiceId: voiceId.trimmingCharacters(in: .whitespacesAndNewlines)
    ) {
    case .success(let updated):
      hydrate(updated, resetFields: true)
      notice = "Preferences saved."
    case .failure:
      errorMessage = "Couldn't save preferences. Include the country code (e.g. +14155550199)."
    }
  }

  private func sendControl(
    _ callId: String,
    action: String,
    message: String? = nil
  ) async {
    busy = true
    errorMessage = nil
    notice = nil
    defer { busy = false }
    switch await room.controlOutboundCall(id: callId, action: action, message: message) {
    case .success(let result):
      notice = result.message
      if action == "steer" {
        instructions[callId] = nil
        whisperCallId = nil
      }
      await reloadCalls()
    case .failure:
      errorMessage = "Couldn't send that live call command."
    }
  }
}

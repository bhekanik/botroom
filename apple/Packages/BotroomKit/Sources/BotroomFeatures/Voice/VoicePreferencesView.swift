import AVFoundation
import BotroomCore
import BotroomDesign
import SwiftUI

enum DeviceVoicePreference {
  static let key = "voice.deviceIdentifier"
}

struct VoicePreferencesView: View {
  let room: RoomStore
  @AppStorage(DeviceVoicePreference.key) private var deviceVoice = ""
  @State private var test: VoiceProviderTest?
  @State private var deviceVoiceName: String?
  @State private var deviceVoiceLoaded: String?

  private var settings: VoicePreferencesStore { room.voicePreferences }

  var body: some View {
    Form {
      if let value = settings.value {
        spend(value)
        Section {
          if let provider = value.chosen(.call) { choice("Live calls", provider, id: "settings.voice.liveCalls") }
          if let provider = value.chosen(.tts) { choice("Read aloud", provider, id: "settings.voice.readAloud") }
          if let provider = value.chosen(.stt) { choice("Dictation", provider, id: "settings.voice.dictation") }
        } header: {
          Text("Your choices")
        } footer: {
          ModelsFootnote(lines: [.init(text: "Live calls stream real-time audio via Gemini Live, OpenAI GPT-Live, Grok Voice, or Streaming Cascade. Read aloud and Dictation control message playback and mic input.")])
        }
        playback(value)
        if !value.providers(.call).isEmpty {
          Section("Live call engines") { ForEach(value.providers(.call)) { row(value, $0) } }
        }
        Section("Read aloud") { ForEach(value.providers(.tts)) { row(value, $0) } }
        Section("Dictation") { ForEach(value.providers(.stt)) { row(value, $0) } }
        if !value.storage {
          Section {} footer: { ServiceStorageNotice(workspace: room.services.workspace, available: false) }
        }
      } else {
        Section { ServiceLoad(page: settings.page, title: "Voice", failed: "Couldn’t load your voice settings") }
      }
      ServicePageProblem(page: settings.page)
    }
    .formStyle(.grouped)
    .pickerStyle(.menu)
    .navigationTitle("Voice")
    .modifier(VoiceTestVisit(test: $test, make: { settings.makeTest(sample: VoiceSample()) }))
    .task { await settings.page.watch() }
    .task(id: deviceVoice) {
      let id = deviceVoice
      guard !id.isEmpty else { return }
      let name = await Task.detached(priority: .userInitiated) { AVSpeechSynthesisVoice(identifier: id)?.name }.value
      guard !Task.isCancelled else { return }
      deviceVoiceName = name
      deviceVoiceLoaded = id
    }
    .task { await room.services.tools.workspace.watch() }
  }

  @ViewBuilder private func spend(_ value: VoicePreferences) -> some View {
    if let spend = value.speechSpend {
      Section("This month") {
        let row = LabeledContent { Text(spend.amount).monospacedDigit().foregroundStyle(spend.reached ? Palette.destructive : Palette.muted) } label: { ServiceWords(title: "Speech spend", help: spend.help) }
        if spend.linksUsage { SettingsPageLink { UsageSettingsView(room: room) } label: { row }.accessibilityIdentifier("settings.voice.usage") } else { row }
      }
    }
  }

  private func playback(_ value: VoicePreferences) -> some View {
    Section {
      SettingsPageLink {
        DeviceVoicePicker(selection: $deviceVoice)
      } label: {
        LabeledContent("Voice on this device", value: deviceVoice.isEmpty ? "Automatic" : deviceVoiceLoaded == deviceVoice ? deviceVoiceName ?? "Automatic" : "")
      }
      .accessibilityIdentifier("settings.voice.deviceVoice")
      Picker("Reading speed", selection: Binding(get: { value.speed }, set: { choose(.speed($0)) })) {
        ForEach(Array(Set([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, value.speed])).sorted(), id: \.self) { speed in
          Text("\(speed.formatted(.number.precision(.fractionLength(0...2))))×").tag(speed)
        }
      }
      .accessibilityIdentifier("settings.voice.speed")
      .disabled(!settings.canChange)
      if let test {
        ServiceActions {
          Button(test.phase == .working ? "Preparing audio…" : "Preview") { test.preview(engine: value.engine, rate: value.speed) }
            .disabled(test.phase != .idle || test.blocked).accessibilityLabel("Preview the reading speed").accessibilityIdentifier("settings.voice.preview")
        }
        if test.blocked { Text(VoiceProviderTest.voiceModeOn).font(.footnote).foregroundStyle(Palette.muted) }
        VoiceTestResult(result: test.result)
      }
      Picker("Dictation language", selection: Binding(get: { value.dictation.language }, set: { choose(.dictation(.language($0))) })) {
        if !value.dictation.languages.contains(where: { $0.id == value.dictation.language }) { Text(value.dictation.language).tag(value.dictation.language) }
        ForEach(value.dictation.languages) { Text($0.name).tag($0.id) }
      }
      .accessibilityIdentifier("settings.voice.dictation.language")
      .disabled(!settings.canChange)
      AutoReadSetting(settings: settings, value: value)
      ServiceOutcome(page: settings.page, keys: [VoicePreferencesStore.Key.settings])
    } header: {
      Text("Playback and language")
    } footer: {
      ModelsFootnote(lines: [.init(text: "The voice on this device is saved on this device only, and is used whenever this device reads."),
                             .init(text: "The dictation language is sent to providers that accept one. Automatic detection works for most.")])
    }
  }

  private func choice(_ title: String, _ provider: VoiceProvider, id: String) -> some View {
    SettingsPageLink { VoiceProviderView(room: room, id: provider.id) } label: {
      HStack(spacing: 10) {
        ServiceDot(tone: provider.state.tone)
        LabeledContent(title, value: provider.shortLabel)
      }
    }
    .accessibilityIdentifier(id)
  }

  private func row(_ value: VoicePreferences, _ provider: VoiceProvider) -> some View {
    SettingsPageLink { VoiceProviderView(room: room, id: provider.id) } label: {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        ServiceDot(tone: provider.state.tone)
        ServiceWords(title: provider.label, help: provider.kind == .call ? "Live calls" : provider.kind == .tts ? "Read aloud" : "Dictation")
        Spacer(minLength: 8)
        Text(value.rowStatus(provider)).font(.footnote.weight(value.isDefault(provider) ? .medium : .regular))
          .foregroundStyle(value.isDefault(provider) ? Palette.foreground : Palette.muted)
          .multilineTextAlignment(.trailing)
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("settings.voice.provider.\(provider.id)")
  }

  private func choose(_ change: VoicePreferenceChange) { Task { await settings.set(change) } }
}

private struct DeviceVoicePicker: View {
  @Binding var selection: String
  @Environment(\.dismiss) private var dismiss
  @State private var search = ""
  @State private var voices: [DeviceVoice] = []

  nonisolated struct DeviceVoice: Sendable {
    let identifier: String
    let name: String
    let language: String
  }

  private nonisolated static func load() -> [DeviceVoice] {
    AVSpeechSynthesisVoice.speechVoices().map { DeviceVoice(identifier: $0.identifier, name: $0.name, language: $0.language) }.sorted {
      $0.language == $1.language ? $0.name.localizedStandardCompare($1.name) == .orderedAscending : $0.language < $1.language
    }
  }

  var body: some View {
    List {
      voiceRow("Automatic", detail: "Follows your device language", id: "")
      ForEach(voices.filter { search.isEmpty || $0.name.localizedStandardContains(search) || language($0).localizedStandardContains(search) }, id: \.identifier) { voice in
        voiceRow(voice.name, detail: language(voice), id: voice.identifier)
      }
    }
    .searchable(text: $search, prompt: "Find a voice or language")
    .navigationTitle("Voice on this device")
    .task { voices = await Task.detached(priority: .userInitiated) { Self.load() }.value }
  }

  private func language(_ voice: DeviceVoice) -> String {
    Locale.current.localizedString(forIdentifier: voice.language) ?? voice.language
  }

  private func voiceRow(_ title: String, detail: String, id: String) -> some View {
    Button {
      selection = id
      dismiss()
    } label: {
      HStack {
        VStack(alignment: .leading) {
          Text(title).foregroundStyle(.primary)
          Text(detail).font(.footnote).foregroundStyle(.secondary)
        }
        Spacer()
        if selection == id { Image(systemName: "checkmark").accessibilityHidden(true) }
      }
      .frame(minHeight: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(selection == id ? [.isSelected] : [])
  }
}

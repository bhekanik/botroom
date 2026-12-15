import BotroomCore
import BotroomDesign
import SwiftUI

struct VoiceProviderView: View {
  let room: RoomStore
  let id: String
  @State private var entry = SecretEntry(limit: 12_000)
  @State private var test: VoiceProviderTest?
  @State private var removing = false

  private var store: VoicePreferencesStore { room.voicePreferences }
  private var page: ServicePage<VoicePreferences> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let value = store.value, let provider = value.provider(id) {
        status(value, provider)
        if provider.canChoose { use(value, provider) }
        if !provider.builtIn || !provider.fields.isEmpty { VoiceProviderSetup(room: room, value: value, provider: provider, entry: entry, removing: $removing) }
      } else {
        Section { ServiceLoad(page: page, title: "Voice", failed: "Couldn’t load your voice settings") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle(store.value?.provider(id)?.label ?? "Voice provider")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .modifier(SecretVisit(entry: entry))
    .modifier(VoiceTestVisit(test: $test, make: { store.makeTest(sample: VoiceSample()) }))
    .task { await page.watch() }
    .task { await room.services.tools.workspace.watch() }
    .alert(removeTitle, isPresented: $removing) {
      Button("Keep it", role: .cancel) {}
      Button(selfHosted ? "Forget server" : "Remove key", role: .destructive) {
        guard let provider = store.value?.provider(id) else { return }
        Task {
          if !provider.selfHosted, let credential = provider.credential { await store.removeKey(credential) } else { await store.removeProvider(provider) }
        }
      }
    } message: {
      Text(selfHosted ? "Its address and token are deleted. If it is your default or fallback, the default moves back to the browser voice or Groq."
        : "Anything that uses it stops working for you, and a default or fallback that needs it moves back to the initial one. Your spend history stays.")
    }
  }

  private var selfHosted: Bool { store.value?.provider(id)?.selfHosted ?? false }
  private var removeTitle: String {
    guard let provider = store.value?.provider(id) else { return "" }
    return provider.selfHosted ? "Forget \(provider.name)?" : "Remove your \(provider.credentialLabel?.lowercased() ?? "key")?"
  }

  private func status(_ value: VoicePreferences, _ provider: VoiceProvider) -> some View {
    Section {
      HStack(spacing: 10) {
        ServiceDot(tone: provider.state.tone)
        Text(provider.state.label)
        if value.isDefault(provider) { VoiceBadge(text: "Default") }
        if value.isFallback(provider) { VoiceBadge(text: "Fallback") }
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("settings.voice.state")
      VStack(alignment: .leading, spacing: 6) {
        Text(provider.id == "browser" ? "Uses an Apple voice on this device. Your words stay here." : provider.price)
        if let reason = provider.reason { Text(reason) }
        if provider.id != "browser" { Text("\(Text(provider.privacy).foregroundStyle(Palette.foreground)) \(provider.privacyNote)") }
        if let deprecation = provider.deprecation { Text("\(deprecation). Keep it only for as long as it works.").foregroundStyle(Palette.foreground) }
        if let languages = provider.languages { Text(languages) }
      }
      .font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
    }
  }

  private func use(_ value: VoicePreferences, _ provider: VoiceProvider) -> some View {
    Section {
      ServiceActions {
        Button(value.isDefault(provider) ? "Default" : "Make default") { Task { await store.makeDefault(provider) } }
          .disabled(!idle || value.isDefault(provider)).accessibilityIdentifier("settings.voice.makeDefault")
        Button(value.isFallback(provider) ? "Stop using as fallback" : "Use as fallback") { Task { await store.useAsFallback(provider, !value.isFallback(provider)) } }
          .disabled(!idle || value.isDefault(provider)).accessibilityIdentifier("settings.voice.useFallback")
      }
      ServiceOutcome(page: page, keys: [VoicePreferencesStore.Key.settings])
      if provider.kind != .call, let test { VoiceTestRow(test: test, provider: provider, enabled: page.pending == nil) }
    } footer: {
      ModelsFootnote(lines: [.init(text: provider.kind == .call
        ? "The default handles live bot calls with low-latency streaming audio and barge-in. If it can’t connect, the fallback is tried."
        : provider.kind == .tts
        ? "The default reads replies aloud and speaks in voice mode. If it fails, the fallback is tried; a server of your own that is offline falls back to the voice on this device."
        : "The default hears dictation and voice mode. If it fails, the fallback is tried.")])
    }
  }
}

struct VoiceBadge: View {
  let text: String

  var body: some View {
    Text(text).font(.caption).padding(.horizontal, 8).padding(.vertical, 2).background(Palette.accent, in: Capsule())
  }
}

struct VoiceTestVisit: ViewModifier {
  @Binding var test: VoiceProviderTest?
  let make: () -> VoiceProviderTest
  @Environment(\.scenePhase) private var scenePhase

  func body(content: Content) -> some View {
    content
      .task {
        let mine = make()
        test = mine
        while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
        mine.cancel()
      }
      .onChange(of: scenePhase) { _, phase in if phase == .background { test?.cancel() } }
  }
}

struct VoiceTestRow: View {
  let test: VoiceProviderTest
  let provider: VoiceProvider
  let enabled: Bool

  private var speaks: Bool { provider.kind == .tts }

  var body: some View {
    ServiceActions {
      if test.phase == .recording {
        Button { test.stopRecording(provider) } label: { label("Stop and transcribe", "stop.fill") }
          .accessibilityIdentifier("settings.voice.test")
      } else {
        Button { if speaks { test.speak(provider) } else { test.record(provider) } } label: {
          label(test.phase == .working ? "Testing…" : speaks ? "Test: read a phrase" : "Test: record a clip", speaks ? "speaker.wave.2" : "mic")
        }
        .disabled(!enabled || test.phase == .working || test.blocked)
        .accessibilityIdentifier("settings.voice.test")
      }
    }
    if test.phase == .recording { Text("Listening. Say a short sentence.").font(.footnote).foregroundStyle(Palette.muted) }
    if test.blocked { Text(VoiceProviderTest.voiceModeOn).font(.footnote).foregroundStyle(Palette.muted) }
    VoiceTestResult(result: test.result)
  }

  private func label(_ words: String, _ symbol: String) -> some View {
    HStack(spacing: 6) {
      Image(systemName: symbol).imageScale(.small).accessibilityHidden(true)
      Text(words)
    }
  }
}

struct VoiceTestResult: View {
  let result: VoiceProviderTest.Result?

  var body: some View {
    if let result {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        if result.ok { Image(systemName: "checkmark").imageScale(.small).accessibilityHidden(true) }
        Text(result.message).fixedSize(horizontal: false, vertical: true)
      }
      .font(.footnote)
      .foregroundStyle(result.ok ? Palette.foreground : Palette.destructive)
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("settings.voice.testResult")
    }
  }
}

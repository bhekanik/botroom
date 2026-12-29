import AVFoundation
import BotroomCore
import BotroomDesign
import SwiftUI

public enum BotVoiceCatalog {
  public struct Option: Identifiable, Hashable, Sendable {
    public let id: String
    public let label: String
    public let detail: String
    public var value: String? { id.isEmpty ? nil : id }
  }

  public static let options: [Option] = [
    Option(id: "", label: "Account default", detail: "Follows your Settings → Voice choice"),
    Option(id: "aura-2-thalia-en", label: "Thalia", detail: "Clear, warm, natural"),
    Option(id: "aura-2-andromeda-en", label: "Andromeda", detail: "Calm, composed"),
    Option(id: "aura-2-apollo-en", label: "Apollo", detail: "Confident, conversational"),
    Option(id: "aura-2-orion-en", label: "Orion", detail: "Deep, steady"),
    Option(id: "aura-asteria-en", label: "Asteria (classic)", detail: "Bright, expressive"),
  ]

  public static func label(for voice: String?) -> String {
    guard let voice, !voice.isEmpty else { return "Account default" }
    return options.first(where: { $0.id == voice })?.label ?? voice
  }
}

@MainActor
@Observable
final class BotVoicePreviewer: NSObject {
  private(set) var playingId: String?
  private let synth = AVSpeechSynthesizer()
  private var player: AVAudioPlayer?
  private var task: Task<Void, Never>?
  #if os(iOS)
  private let session = PlaybackSession(.preview)
  #endif

  func preview(option: BotVoiceCatalog.Option, botId: String, botName: String, room: RoomStore) {
    if playingId == option.id {
      stop()
      return
    }
    stop()
    playingId = option.id
    let sample = "Hi, this is \(botName). Ready whenever you want to talk."
    task = Task { [weak self] in
      guard let self else { return }
      let audio = await room.previewBotVoice(option.value, sample: sample, botId: botId)
      guard !Task.isCancelled, self.playingId == option.id else { return }
      #if os(iOS)
      do {
        try await self.session.activate()
      } catch {
        if !Task.isCancelled, self.playingId == option.id { self.stop() }
        return
      }
      guard !Task.isCancelled, self.playingId == option.id else { return }
      #endif
      let preview: AVAudioPlayer?
      if case .audio(let data)? = audio {
        do {
          preview = try await PlaybackSession.prepare(data)
        } catch is CancellationError {
          if !Task.isCancelled, self.playingId == option.id { self.stop() }
          return
        } catch {
          preview = nil
        }
      } else {
        preview = nil
      }
      guard !Task.isCancelled, self.playingId == option.id else { return }
      if let avPlayer = preview {
        self.player = avPlayer
        guard avPlayer.play() else { return self.stop() }
        let duration = max(0.8, avPlayer.duration)
        try? await Task.sleep(for: .seconds(duration + 0.15))
        if !Task.isCancelled, self.playingId == option.id { self.stop() }
      } else {
        let utterance = AVSpeechUtterance(string: sample)
        if let id = UserDefaults.standard.string(forKey: DeviceVoicePreference.key), !id.isEmpty {
          utterance.voice = AVSpeechSynthesisVoice(identifier: id)
        }
        self.synth.speak(utterance)
        try? await Task.sleep(for: .seconds(2.8))
        if !Task.isCancelled, self.playingId == option.id { self.stop() }
      }
    }
  }

  func stop() {
    task?.cancel()
    task = nil
    player?.stop()
    player = nil
    synth.stopSpeaking(at: .immediate)
    playingId = nil
    #if os(iOS)
    session.deactivate()
    #endif
  }
}

struct BotVoicePicker: View {
  let botId: String
  let botName: String
  let currentVoice: String?
  let room: RoomStore
  @State private var selected: String
  @State private var saving = false
  @State private var problem: String?
  @State private var previewer = BotVoicePreviewer()
  @Environment(\.dismiss) private var dismiss

  init(botId: String, botName: String, currentVoice: String?, room: RoomStore) {
    self.botId = botId
    self.botName = botName
    self.currentVoice = currentVoice
    self.room = room
    _selected = State(initialValue: currentVoice ?? "")
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          ForEach(BotVoiceCatalog.options) { option in
            HStack(spacing: 12) {
              Button {
                Haptics.play(.selection)
                select(option)
              } label: {
                HStack(spacing: 10) {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(option.label)
                      .font(Typography.body)
                      .foregroundStyle(Palette.foreground)
                    Text(option.detail)
                      .font(Typography.meta)
                      .foregroundStyle(Palette.muted)
                  }
                  Spacer(minLength: 8)
                  if selected == option.id {
                    Image(systemName: "checkmark")
                      .font(.system(size: 14, weight: .semibold))
                      .foregroundStyle(Palette.primary)
                  }
                }
                .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
              .disabled(saving)

              Button {
                Haptics.play(.tap)
                previewer.preview(option: option, botId: botId, botName: botName, room: room)
              } label: {
                Image(systemName: previewer.playingId == option.id ? "stop.fill" : "play.fill")
                  .font(.system(size: 12, weight: .semibold))
                  .foregroundStyle(Palette.foreground)
                  .frame(width: 34, height: 34)
                  .background(Palette.accent, in: Circle())
                  .frame(width: 44, height: 44)
                  .contentShape(Circle())
              }
              .buttonStyle(TactilePressStyle(scale: 0.92))
              .accessibilityLabel(previewer.playingId == option.id ? "Stop \(option.label) preview" : "Preview \(option.label)")
            }
          }
        } header: {
          Text("Voice for \(botName)")
        } footer: {
          Text("Tap play to preview any voice. Plays aloud even when your ringer switch is silent.")
        }

        if let problem {
          Section {
            ProfileProblemText(problem)
          }
        }
      }
      .groupForm()
      .navigationTitle("Voice")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Done") { dismiss() }
        }
      }
    }
    .onDisappear { previewer.stop() }
  }

  private func select(_ option: BotVoiceCatalog.Option) {
    let previous = selected
    selected = option.id
    saving = true
    problem = nil
    Task {
      let outcome = await room.setBotVoice(option.value, botId: botId)
      saving = false
      if case .refused(let message) = outcome {
        selected = previous
        problem = message
      }
    }
  }
}

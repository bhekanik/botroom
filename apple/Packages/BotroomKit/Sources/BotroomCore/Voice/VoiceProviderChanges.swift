import Foundation

extension VoicePreferencesStore {
  public enum Key {
    public static let settings = "settings"
    public static let key = "key"
    public static let remove = "remove"
    public static let provider = "provider"
  }

  @discardableResult public func saveKey(_ credential: String, _ key: SecretText) async -> Bool {
    let ending = key.ending
    return await page.change(Key.key, .service("/api/v1/voice/keys", ["provider": credential, "key": key.value])) {
      $1.key(credential).saved.landed(ending, since: $0.key(credential).saved)
    }
  }

  @discardableResult public func removeKey(_ credential: String) async -> Bool {
    await page.change(Key.remove, .service("/api/v1/voice/keys/remove", ["provider": credential])) { !$1.key(credential).connected }
  }

  @discardableResult public func saveProvider(_ provider: VoiceProvider, config: [String: String], token: SecretText?) async -> Bool {
    struct Body: Encodable { let provider: String; let config: [String: String]; let token: String? }
    let ending = token?.ending
    let body = Body(provider: provider.id, config: config, token: token?.value)
    return await page.change(Key.provider, .service("/api/v1/voice/providers", body)) { before, now in
      guard let saved = now.provider(provider.id)?.config,
            config.allSatisfy({ Self.address(saved[$0.key] ?? "") == Self.address($0.value) }) else { return false }
      if let ending { return now.key(provider.credential).saved.landed(ending, since: before.key(provider.credential).saved) }
      return config.contains { Self.address(before.provider(provider.id)?.config[$0.key] ?? "") != Self.address($0.value) }
    }
  }

  @discardableResult public func removeProvider(_ provider: VoiceProvider) async -> Bool {
    await page.change(Key.remove, .service("/api/v1/voice/providers/remove", ["provider": provider.id])) { $1.provider(provider.id)?.hasServer == false }
  }

  public func makeDefault(_ provider: VoiceProvider) async {
    switch provider.kind {
    case .tts: await set(.engine(provider.id))
    case .stt: await set(.dictation(.provider(provider.id)))
    case .call: await set(.callEngine(provider.id))
    }
  }

  public func useAsFallback(_ provider: VoiceProvider, _ on: Bool) async {
    let id = on ? provider.id : nil
    switch provider.kind {
    case .tts: await set(.fallback(id))
    case .stt: await set(.dictation(.fallback(id)))
    case .call: await set(.callFallback(id))
    }
  }

  private nonisolated static func address(_ text: String) -> String {
    var text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    while text.hasSuffix("/") { text.removeLast() }
    return text
  }
}

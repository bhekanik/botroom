import Foundation
import Observation

@MainActor @Observable
public final class OpenRouterStore {
  public enum Key {
    public static let save = "key"
    public static let remove = "remove"
    public static let refresh = "refresh"
    public static let ranking = "ranking"
    public static let rankingKey = "aa-key"
    public static let removeRankingKey = "aa-remove"
    public static func model(_ id: String) -> String { "model:\(id)" }
  }
  public struct Undo: Equatable, Sendable {
    public let words: String
    let measured: Bool
    let id: Int
  }

  public let page: ServicePage<OpenRouterSettings>
  public private(set) var undo: Undo?
  public var value: OpenRouterSettings? { page.value }
  private static let root = "/api/v1/providers/openrouter"

  init(_ account: ServiceAccount) {
    page = ServicePage(account: account, path: Self.root, unreadable: "Couldn’t load your OpenRouter settings", decode: ServiceEnvelope<OpenRouterSettings>.decode)
  }

  func suspend() { page.suspend(); undo = nil }

  @discardableResult public func save(_ key: SecretText) async -> Bool {
    let ending = key.ending
    return await page.change(Key.save, .service("\(Self.root)/key", ["key": key.value])) { $1.saved.landed(ending, since: $0.saved) }
  }

  @discardableResult public func remove() async -> Bool {
    await page.change(Key.remove, .service("\(Self.root)/key/remove")) { !$1.connected }
  }

  @discardableResult public func refreshList() async -> Bool {
    await page.change(Key.refresh, .service("\(Self.root)/refresh")) { $1.fetched != nil && $1.fetched != $0.fetched }
  }

  @discardableResult public func show(_ id: String, _ on: Bool) async -> Bool {
    struct Body: Encodable { let id: String; let enabled: Bool }
    guard value?.isOn(id) != on else { return false }
    return await page.change(Key.model(id), .service("\(Self.root)/models/enabled", Body(id: id, enabled: on))) { $1.isOn(id) == on }
  }

  @discardableResult public func saveRankingKey(_ key: SecretText) async -> Bool {
    let ending = key.ending
    return await page.change(Key.rankingKey, .service("\(Self.root)/rankings/key", ["key": key.value])) {
      guard let now = $1.rankings?.key?.saved else { return false }
      return now.landed(ending, since: $0.rankings?.key?.saved ?? SavedKey())
    }
  }

  @discardableResult public func removeRankingKey() async -> Bool {
    await page.change(Key.removeRankingKey, .service("\(Self.root)/rankings/key/remove")) { $1.rankings?.key?.connected == false }
  }

  @discardableResult public func rank(measured: Bool) async -> Bool {
    struct Body: Encodable { let value: String; let expectedRevision: Int }
    guard let rankings = value?.rankings, rankings.measured != measured else { return false }
    let body = Body(value: measured ? "measured" : "curated", expectedRevision: rankings.revision ?? 0)
    return await rank(measured, .service("/api/v1/model-settings/ranking", body), undoable: true)
  }

  @discardableResult public func undoRanking() async -> Bool {
    struct Body: Encodable { let id: Int; let expectedRevision: Int }
    guard let undo else { return false }
    return await rank(undo.measured, .service("/api/v1/model-settings/ranking/undo", Body(id: undo.id, expectedRevision: undo.id)), undoable: false)
  }

  private func rank(_ measured: Bool, _ request: PreferenceRequest?, undoable: Bool) async -> Bool {
    struct Saved: Decodable { let revision: Int? }
    let before = value?.rankings?.measured ?? true
    undo = nil
    guard let result = await page.change(Key.ranking, request, decode: ServiceEnvelope<Saved>.decode, adopt: { _ in nil }, landed: { before, now in
      now.rankings?.measured == measured && now.rankings?.revision != before.rankings?.revision
    }) else { return false }
    if undoable, let id = result.receipt?.revision {
      undo = Undo(words: measured ? "Ranking by measured data" : "Using the curated families", measured: before, id: id)
    }
    return true
  }
}

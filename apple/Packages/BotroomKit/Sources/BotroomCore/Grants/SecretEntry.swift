import Foundation
import Observation

public struct SecretValues: Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
  let fields: [String: String]

  public var description: String { "SecretValues" }
  public var debugDescription: String { description }
  public var customMirror: Mirror { Mirror(self, children: [:]) }
}

@MainActor @Observable
public final class SecretEntry: CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
  public static let limit = 8192

  private var typed: [String: String] = [:]
  @ObservationIgnored private var visit = 0

  @ObservationIgnored private let limit: Int

  public init(limit: Int = SecretEntry.limit) { self.limit = limit }

  public var isEmpty: Bool { typed.isEmpty }

  public func open() -> Int {
    clear()
    visit += 1
    return visit
  }

  public func close(_ visit: Int) {
    if visit == self.visit { clear() }
  }

  public func clear() {
    if !typed.isEmpty { typed = [:] }
  }

  public subscript(_ field: String) -> String {
    get { typed[field] ?? "" }
    set { typed[field] = newValue.isEmpty ? nil : QuestionAsk.limited(newValue, to: limit) }
  }

  public func missing(_ fields: [CredentialAsk.Field]) -> CredentialAsk.Field? { fields.first { self[$0.name].isEmpty } }

  public func missing(_ ask: CredentialAsk) -> CredentialAsk.Field? { missing(ask.fields) }

  public func take(for ask: CredentialAsk) -> SecretValues { take(ask.fields) }

  public func take(_ fields: [CredentialAsk.Field]) -> SecretValues {
    let names = Set(fields.map(\.name))
    let values = SecretValues(fields: typed.filter { names.contains($0.key) })
    clear()
    return values
  }

  public nonisolated var description: String { "SecretEntry" }
  public nonisolated var debugDescription: String { description }
  public nonisolated var customMirror: Mirror { Mirror(self, children: [:]) }
}

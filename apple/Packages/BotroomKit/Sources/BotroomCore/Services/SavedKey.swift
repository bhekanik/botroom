import Foundation

public struct SecretText: Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
  let value: String

  init(_ value: String) { self.value = value.trimmingCharacters(in: .whitespacesAndNewlines) }

  var ending: String { String(value.suffix(4)) }
  public var isEmpty: Bool { value.isEmpty }
  public var description: String { "SecretText" }
  public var debugDescription: String { description }
  public var customMirror: Mirror { Mirror(self, children: [:]) }
}

extension SecretEntry {
  public func take(_ field: String) -> SecretText {
    defer { clear() }
    return SecretText(self[field])
  }

  public func peek(_ field: String) -> SecretText { SecretText(self[field]) }

  public func isBlank(_ field: String) -> Bool { peek(field).isEmpty }
}

struct SavedKey: Equatable, Sendable {
  var connected = false
  var readable = false
  var last4: String?
  var updated: Double?

  func landed(_ ending: String, since before: SavedKey) -> Bool {
    guard connected, readable, last4 == ending else { return false }
    if let updated { return updated != before.updated }
    return !(before.connected && before.readable && before.last4 == ending)
  }
}

import Foundation
import Security

public protocol SessionVault: Sendable {
  func read(origin: String, accountId: String) throws -> String?
  func write(_ token: String, origin: String, accountId: String) throws
  func delete(origin: String, accountId: String) throws
}

public struct KeychainError: Error, Equatable, Sendable { public let status: OSStatus }

public struct KeychainSessionVault: SessionVault {
  private let service = "xyz.planetaryescape.Botroom.session"
  private let accessGroup: String?

  public init(accessGroup: String? = nil) { self.accessGroup = accessGroup }

  private func query(origin: String, accountId: String) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: origin + "|" + accountId,
      kSecUseDataProtectionKeychain as String: true,
    ]
    if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
    return query
  }

  public func read(origin: String, accountId: String) throws -> String? {
    var query = query(origin: origin, accountId: accountId)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = item as? Data else { throw KeychainError(status: status) }
    return String(data: data, encoding: .utf8)
  }

  public func write(_ token: String, origin: String, accountId: String) throws {
    let base = query(origin: origin, accountId: accountId)
    let data = Data(token.utf8)
    let update: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      kSecAttrSynchronizable as String: false,
    ]
    let updateStatus = SecItemUpdate(base as CFDictionary, update as CFDictionary)
    if updateStatus == errSecSuccess { return }
    if updateStatus != errSecItemNotFound {
      throw KeychainError(status: updateStatus)
    }
    var insert = base
    insert[kSecValueData as String] = data
    insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    insert[kSecAttrSynchronizable as String] = false
    let status = SecItemAdd(insert as CFDictionary, nil)
    guard status == errSecSuccess else { throw KeychainError(status: status) }
  }

  public func delete(origin: String, accountId: String) throws {
    let status = SecItemDelete(query(origin: origin, accountId: accountId) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError(status: status) }
  }

  public func deleteAll() {
    var query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecUseDataProtectionKeychain as String: true]
    if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
    SecItemDelete(query as CFDictionary)
  }
}

public final class MemorySessionVault: SessionVault, @unchecked Sendable {
  private let lock = NSLock()
  private var items: [String: String] = [:]
  public init() {}
  public func read(origin: String, accountId: String) throws -> String? { lock.withLock { items[origin + "|" + accountId] } }
  public func write(_ token: String, origin: String, accountId: String) throws { lock.withLock { items[origin + "|" + accountId] = token } }
  public func delete(origin: String, accountId: String) throws { _ = lock.withLock { items.removeValue(forKey: origin + "|" + accountId) } }
}

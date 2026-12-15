import Foundation

public struct Account: Codable, Hashable, Sendable {
  public let id: String
  public let name: String
  public let email: String

  public init(id: String, name: String, email: String) {
    self.id = id
    self.name = name
    self.email = email
  }
}

public struct ConnectionProfile: Codable, Hashable, Sendable {
  public let address: BotroomAddress
  public let account: Account

  public init(address: BotroomAddress, account: Account) {
    self.address = address
    self.account = account
  }

  public var partition: String {
    let raw = address.originHeader + "|" + account.id
    return raw.utf8.reduce(into: UInt64(14695981039346656037)) { hash, byte in
      hash = (hash ^ UInt64(byte)) &* 1099511628211
    }.description
  }
}

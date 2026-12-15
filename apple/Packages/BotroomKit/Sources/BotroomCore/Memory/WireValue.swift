import Foundation

public enum WireValue: Codable, Equatable, Sendable {
  case null
  case bool(Bool)
  case integer(Int)
  case number(Double)
  case text(String)
  case list([WireValue])
  case object([String: WireValue])

  public init(from decoder: Decoder) throws {
    let value = try decoder.singleValueContainer()
    if value.decodeNil() { self = .null }
    else if let flag = try? value.decode(Bool.self) { self = .bool(flag) }
    else if let whole = try? value.decode(Int.self) { self = .integer(whole) }
    else if let number = try? value.decode(Double.self) { self = .number(number) }
    else if let text = try? value.decode(String.self) { self = .text(text) }
    else if let list = try? value.decode([WireValue].self) { self = .list(list) }
    else { self = .object(try value.decode([String: WireValue].self)) }
  }

  public func encode(to encoder: Encoder) throws {
    var value = encoder.singleValueContainer()
    switch self {
    case .null: try value.encodeNil()
    case .bool(let flag): try value.encode(flag)
    case .integer(let whole): try value.encode(whole)
    case .number(let number): try value.encode(number)
    case .text(let text): try value.encode(text)
    case .list(let list): try value.encode(list)
    case .object(let fields): try value.encode(fields)
    }
  }

  var text: String? { if case .text(let text) = self { text } else { nil } }
  var list: [WireValue]? { if case .list(let list) = self { list } else { nil } }
  var integer: Int? { if case .integer(let whole) = self { whole } else { nil } }
  var flag: Bool? { if case .bool(let flag) = self { flag } else { nil } }
  subscript(_ field: String) -> WireValue? { if case .object(let fields) = self { fields[field] } else { nil } }

  func printed(_ indent: String = "") -> String {
    let inner = indent + "  "
    switch self {
    case .null: return "null"
    case .bool(let flag): return flag ? "true" : "false"
    case .integer(let whole): return String(whole)
    case .number(let number): return String(number)
    case .text(let text): return Self.quoted(text)
    case .list(let list):
      return list.isEmpty ? "[]" : "[\n" + list.map { inner + $0.printed(inner) }.joined(separator: ",\n") + "\n\(indent)]"
    case .object(let fields):
      return Self.printed(fields.sorted { $0.key < $1.key }.map { ($0.key, $0.value) }, indent)
    }
  }

  static func printed(_ fields: [(String, WireValue)], _ indent: String = "") -> String {
    let inner = indent + "  "
    return fields.isEmpty ? "{}" : "{\n" + fields.map { "\(inner)\(quoted($0.0)): \($0.1.printed(inner))" }.joined(separator: ",\n") + "\n\(indent)}"
  }

  private static func quoted(_ text: String) -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    return (try? encoder.encode(text)).flatMap { String(data: $0, encoding: .utf8) } ?? "\"\""
  }
}

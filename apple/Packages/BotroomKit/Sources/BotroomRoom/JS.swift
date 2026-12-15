import Foundation

public enum JS {
  public static func hypot(_ a: Double, _ b: Double) -> Double {
    if a.isNaN || b.isNaN { return a.isInfinite || b.isInfinite ? .infinity : .nan }
    let x = abs(a), y = abs(b)
    let largest = max(x, y)
    if largest == .infinity { return .infinity }
    if largest == 0 { return 0 }
    let n1 = x / largest, n2 = y / largest
    return (n1 * n1 + n2 * n2).squareRoot() * largest
  }

  public static func round(_ x: Double) -> Double {
    guard x.isFinite else { return x }
    let down = x.rounded(.down)
    return x - down >= 0.5 ? down + 1 : down
  }

  public static func localeCompare(_ a: String, _ b: String) -> Int {
    if a == b { return 0 }
    if plain(a), plain(b) { return codeUnitLess(a, b) ? -1 : 1 }
    let keyA = collationKey(a), keyB = collationKey(b)
    for level in 0..<3 {
      let order = compare(keyA[level], keyB[level])
      if order != 0 { return order }
    }
    return codeUnitLess(a, b) ? -1 : 1
  }

  public static func codeUnitLess(_ a: String, _ b: String) -> Bool {
    a.utf16.lexicographicallyPrecedes(b.utf16)
  }

  private static func plain(_ text: String) -> Bool {
    text.utf16.allSatisfy { $0 == 45 || (48...57).contains($0) || (97...122).contains($0) }
  }

  private static func compare(_ a: [Int], _ b: [Int]) -> Int {
    for (x, y) in zip(a, b) where x != y { return x < y ? -1 : 1 }
    return a.count == b.count ? 0 : (a.count < b.count ? -1 : 1)
  }

  private static func collationKey(_ text: String) -> [[Int]] {
    var primary: [Int] = []
    var secondary: [Int] = []
    var tertiary: [Int] = []
    for scalar in text.unicodeScalars {
      let folded = String(scalar).folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en"))
      for base in folded.unicodeScalars { primary.append(primaryWeight(base)) }
      let plain = String(scalar).folding(options: .caseInsensitive, locale: Locale(identifier: "en"))
      secondary.append(plain == folded ? 0 : 1)
      tertiary.append(CharacterSet.uppercaseLetters.contains(scalar) ? 1 : 0)
    }
    return [primary, secondary, tertiary]
  }

  private static func primaryWeight(_ scalar: Unicode.Scalar) -> Int {
    let v = Int(scalar.value)
    switch scalar {
    case " ": return 100
    case "_": return 101
    case "-": return 102
    case ",": return 103
    case ";": return 104
    case ":": return 105
    case "!": return 106
    case "?": return 107
    case ".": return 108
    case "'": return 109
    case "\"": return 110
    case "(": return 111
    case ")": return 112
    case "[": return 113
    case "]": return 114
    case "{": return 115
    case "}": return 116
    case "@": return 117
    case "*": return 118
    case "/": return 119
    case "\\": return 120
    case "&": return 121
    case "#": return 122
    case "%": return 123
    case "`": return 124
    case "^": return 125
    case "+": return 126
    case "<": return 127
    case "=": return 128
    case ">": return 129
    case "|": return 130
    case "~": return 131
    case "$": return 132
    default: break
    }
    if (48...57).contains(v) { return 1000 + v }
    if (97...122).contains(v) { return 2000 + v }
    return 10_000 + v
  }
}

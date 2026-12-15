import Foundation

public enum SpeechText {
  public static func needsServerPreparation(_ markdown: String) -> Bool {
    if markdown.contains("```") { return true }
    if markdown.contains("$$") { return true }
    if markdown.range(of: #"(?m)^\s*\|.+\|\s*$"#, options: .regularExpression) != nil &&
       markdown.range(of: #"(?m)^\s*\|?\s*[-:]+\s*\|"#, options: .regularExpression) != nil {
      return true
    }
    return markdown.range(of: #"[\{\}\[\]]|=>|::|!==|===|\|\||&&|\bfn\s*\("#, options: .regularExpression) != nil
  }

  public static func words(_ markdown: String) -> String {
    guard let parsed = try? AttributedString(markdown: markdown, options: .init(interpretedSyntax: .full)) else { return "" }
    struct Block {
      let id: Int
      let code: Bool
      let language: String?
      let heading: Bool
      let tableId: Int?
      let isHeaderRow: Bool
      let rowId: Int?
      let colIndex: Int?
      var text: String
    }
    var blocks: [Block] = []
    for run in parsed.runs {
      let intents = run.presentationIntent?.components ?? []
      if run.inlinePresentationIntent?.contains(.inlineHTML) == true || run.inlinePresentationIntent?.contains(.blockHTML) == true { continue }
      let codeIntent = intents.first { if case .codeBlock = $0.kind { true } else { false } }
      var codeLang: String? = nil
      if let codeIntent, case .codeBlock(let hint) = codeIntent.kind { codeLang = hint }
      let heading = intents.contains { if case .header = $0.kind { true } else { false } }
      let tableId = intents.first { if case .table = $0.kind { true } else { false } }?.identity
      let isHeaderRow = intents.contains { $0.kind == .tableHeaderRow }
      let rowId = intents.first { if case .tableRow = $0.kind { true } else { false } }?.identity
      var colIndex: Int? = nil
      for intent in intents {
        if case .tableCell(let columnIndex) = intent.kind { colIndex = columnIndex; break }
      }
      let id = intents.first?.identity ?? 0
      var text = String(parsed[run.range].characters)
      if run.inlinePresentationIntent?.contains(.code) == true {
        text = cleanCodeSpan(text)
      }
      if let link = run.link, text == link.absoluteString || text.lowercased().hasPrefix("https://") || text.lowercased().hasPrefix("http://") {
        text = spokenLink(link.absoluteString)
      } else if run.link == nil, let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) {
        let value = text as NSString
        for match in detector.matches(in: text, range: NSRange(location: 0, length: value.length)).reversed() {
          if let range = Range(match.range, in: text) { text.replaceSubrange(range, with: spokenLink(String(text[range]))) }
        }
      }
      if blocks.last?.id == id { blocks[blocks.count - 1].text += text }
      else {
        blocks.append(Block(id: id, code: codeIntent != nil, language: codeLang, heading: heading, tableId: tableId, isHeaderRow: isHeaderRow, rowId: rowId, colIndex: colIndex, text: text))
      }
    }

    var result: [String] = []
    var i = 0
    while i < blocks.count {
      let block = blocks[i]
      if let tableId = block.tableId {
        var headers: [String] = []
        var rows: [[String]] = []
        var currentRowId: Int? = nil
        var currentRow: [String] = []
        while i < blocks.count && blocks[i].tableId == tableId {
          let cell = blocks[i]
          let value = normalizeUnits(cell.text.split(whereSeparator: \.isWhitespace).joined(separator: " "))
          if cell.isHeaderRow {
            headers.append(value)
          } else {
            if currentRowId != nil && currentRowId != cell.rowId {
              rows.append(currentRow)
              currentRow = []
            }
            currentRowId = cell.rowId
            currentRow.append(value)
          }
          i += 1
        }
        if !currentRow.isEmpty { rows.append(currentRow) }
        result.append(narrateTable(headers: headers, rows: rows))
        continue
      }
      if block.code {
        result.append(narrateCode(block.text, language: block.language))
        i += 1
        continue
      }
      var text = normalizeUnits(block.text.split(whereSeparator: \.isWhitespace).joined(separator: " "))
      if !text.isEmpty {
        if block.heading, !".!?:".contains(text.last!) { text += "." }
        result.append(text)
      }
      i += 1
    }
    return result.joined(separator: "\n\n")
  }

  private static func spokenLink(_ raw: String) -> String {
    guard let url = URL(string: raw), let host = url.host?.replacingOccurrences(of: "www.", with: ""), !host.isEmpty else {
      return "link"
    }
    return "link to \(host)"
  }

  private static func normalizeUnits(_ text: String) -> String {
    var out = text
    let swaps: [(String, String)] = [
      (#"\b(\d+(?:\.\d+)?)\s*ms\b"#, "$1 milliseconds"),
      (#"\b(\d+(?:\.\d+)?)\s*MiB\b"#, "$1 megabytes"),
      (#"\b(\d+(?:\.\d+)?)\s*GiB\b"#, "$1 gigabytes"),
      (#"\b(\d+(?:\.\d+)?)\s*MB\b"#, "$1 megabytes"),
      (#"\b(\d+(?:\.\d+)?)\s*GB\b"#, "$1 gigabytes"),
      (#"\b(\d+(?:\.\d+)?)\s*s\b(?=\s|[.,;!?)]|$)"#, "$1 seconds"),
    ]
    for (pattern, replacement) in swaps {
      out = out.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
    }
    return out
      .replacingOccurrences(of: "!==", with: " is not equal to ")
      .replacingOccurrences(of: "!=", with: " is not equal to ")
      .replacingOccurrences(of: "===", with: " equals ")
      .replacingOccurrences(of: "==", with: " equals ")
      .replacingOccurrences(of: ">=", with: " greater than or equal to ")
      .replacingOccurrences(of: "<=", with: " less than or equal to ")
      .replacingOccurrences(of: "=>", with: " maps to ")
      .replacingOccurrences(of: "->", with: " to ")
      .replacingOccurrences(of: "&&", with: " and ")
      .replacingOccurrences(of: "||", with: " or ")
      .replacingOccurrences(of: "??", with: " or if missing ")
      .replacingOccurrences(of: "?.", with: " dot ")
      .replacingOccurrences(of: "::", with: " ")
      .split(whereSeparator: \.isWhitespace)
      .joined(separator: " ")
  }

  private static func cleanCodeSpan(_ raw: String) -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return "" }
    guard trimmed.range(of: #"[\{\}\[\]]|=>|::|!==|===|\|\||&&|\bfn\s*\("#, options: .regularExpression) != nil else {
      return trimmed
    }
    return normalizeUnits(trimmed)
      .replacingOccurrences(of: #"[\{\}\[\]\(\)<>`;:]"#, with: " ", options: .regularExpression)
      .split(whereSeparator: \.isWhitespace)
      .joined(separator: " ")
  }

  private static func isBlankCell(_ value: String) -> Bool {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty || trimmed == "-" || trimmed == "—" || trimmed == "–" || trimmed.lowercased() == "n/a"
  }

  private static func narrateTable(headers: [String], rows: [[String]]) -> String {
    let colCount = max(headers.count, rows.map(\.count).max() ?? 0)
    guard colCount > 0 else { return "" }
    let cleanHeaders = (0..<colCount).map { idx -> String in
      let h = idx < headers.count ? headers[idx].trimmingCharacters(in: .whitespacesAndNewlines) : ""
      return h.isEmpty ? "Column \(idx + 1)" : h
    }
    let headerList: String
    if cleanHeaders.count == 1 { headerList = cleanHeaders[0] }
    else if cleanHeaders.count == 2 { headerList = "\(cleanHeaders[0]) and \(cleanHeaders[1])" }
    else { headerList = cleanHeaders.dropLast().joined(separator: ", ") + ", and " + cleanHeaders.last! }
    let intro = "Here is a \(colCount)-column table with columns \(headerList)."
    if rows.isEmpty { return "\(intro) It has no data rows." }
    let spokenRows = rows.enumerated().map { rowIndex, row -> String in
      let pairs = cleanHeaders.enumerated().map { colIndex, header -> String in
        let raw = colIndex < row.count ? row[colIndex] : ""
        let value = isBlankCell(raw) ? "not specified" : raw
        return "\(header) is \(value)"
      }
      return "Row \(rowIndex + 1): \(pairs.joined(separator: ", "))."
    }
    return ([intro] + spokenRows).joined(separator: " ")
  }

  private static func narrateCode(_ raw: String, language: String?) -> String {
    let key = (language ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let labels = ["ts": "TypeScript", "tsx": "TypeScript React", "typescript": "TypeScript", "js": "JavaScript", "javascript": "JavaScript",
                  "py": "Python", "python": "Python", "rs": "Rust", "rust": "Rust", "sh": "shell", "bash": "shell", "zsh": "shell",
                  "sql": "SQL", "json": "JSON", "swift": "Swift", "go": "Go"]
    let label = labels[key] ?? (key.isEmpty ? "code" : key)
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return "Here is an empty \(label) snippet." }
    let lineCount = trimmed.split(separator: "\n", omittingEmptySubsequences: true).count
    if let match = trimmed.range(of: #"\b(?:fn|function|def|func|class|struct|enum)\s+([a-zA-Z0-9_]+)"#, options: .regularExpression) {
      let token = String(trimmed[match]).split(separator: " ").last.map(String.init) ?? ""
      let spokenName = token.replacingOccurrences(of: "_", with: " ")
      return "Here is a \(label) snippet defining \(spokenName)."
    }
    return "Here is a \(lineCount)-line \(label) snippet."
  }

  public static func pieces(_ text: String, first: Int, limit: Int) -> [String] {
    let sentences = text.split(separator: /\n{2,}/).flatMap { sentences(String($0)) }
    var chunks: [String] = [], current = ""
    for sentence in sentences {
      let parts = sentence.utf16.count > min(limit, first) ? Self.chunks(sentence, limit: chunks.isEmpty && current.isEmpty ? first : limit) : [sentence]
      for piece in parts {
        let room = chunks.isEmpty ? first : limit
        if !current.isEmpty, current.utf16.count + 1 + piece.utf16.count > room {
          chunks.append(current)
          current = piece
        } else {
          current = current.isEmpty ? piece : "\(current) \(piece)"
        }
      }
    }
    if !current.isEmpty { chunks.append(current) }
    return chunks
  }

  private static func sentences(_ paragraph: String) -> [String] {
    var found: [String] = [], current = "", ended = false
    for character in paragraph {
      if ended, character.isWhitespace {
        found.append(current)
        current = ""
        ended = false
        continue
      }
      current.append(character)
      ended = ".!?…".contains(character)
    }
    found.append(current)
    return found.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
  }

  public static func chunks(_ text: String, limit: Int = 1800) -> [String] {
    guard limit > 0 else { return [] }
    var chunks: [String] = [], current = ""
    for word in text.split(whereSeparator: \.isWhitespace) {
      if !current.isEmpty, current.utf16.count + 1 + word.utf16.count > limit { chunks.append(current); current = "" }
      var remainder = String(word)
      while remainder.utf16.count > limit {
        var piece = ""
        for character in remainder {
          guard piece.utf16.count + String(character).utf16.count <= limit else { break }
          piece.append(character)
        }
        guard !piece.isEmpty else { return [] }
        chunks.append(piece)
        remainder.removeFirst(piece.count)
      }
      if !remainder.isEmpty { current += (current.isEmpty ? "" : " ") + remainder }
    }
    if !current.isEmpty { chunks.append(current) }
    return chunks
  }
}

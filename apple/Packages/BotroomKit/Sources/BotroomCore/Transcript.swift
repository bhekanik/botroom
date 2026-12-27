import BotroomContract
import Foundation

public struct TranscriptMessage: Identifiable, Hashable, Sendable, Codable {
  public enum Speaker: String, Hashable, Sendable, Codable { case person, bot }

  public let id: String
  public let entryId: String
  public let speaker: Speaker
  public let text: String
  public private(set) var failure: String?
  public let date: Date?
  public internal(set) var runId: String?
  public let model: String?
  public let retryOf: String?
  public let reference: MessageReference?
  public let replyTo: QuotedMessage?
  public var media: [String: String]? = nil
  public var output: TranscriptOutput? = nil
  public var journalId: String? = nil
  public var editOf: String? = nil
  public var attachments: [MessageAttachment]? = nil
  public var failureDetail: String? = nil
  public var failureKind: String? = nil

  public init(id: String, entryId: String, speaker: Speaker, text: String, failure: String? = nil, date: Date? = nil, runId: String? = nil, model: String? = nil, retryOf: String? = nil, reference: MessageReference? = nil, replyTo: QuotedMessage? = nil) {
    self.id = id
    self.entryId = entryId
    self.speaker = speaker
    self.text = text
    self.failure = failure
    self.date = date
    self.runId = runId
    self.model = model
    self.retryOf = retryOf
    self.reference = reference
    self.replyTo = replyTo
  }
}

public struct TranscriptPage: Sendable, Equatable, Codable {
  public struct Window: Sendable, Equatable, Codable {
    public var start: Int
    public var total: Int
    public var firstId: String?
    public var lastId: String?
    public var hasEarlier: Bool
    public var hasLater: Bool
  }

  public let entryIds: [String]
  public let messages: [TranscriptMessage]
  public let window: Window
  public let liveText: String?
  public let receipts: [TranscriptReceipt]?
  public let workFacts: [TranscriptWorkFact]?
  public let preferenceCalls: [PreferenceCall]?
  public var searchSetups: [SearchSetupMark]? = nil
  public internal(set) var lastRun: String?

  public init(entryIds: [String], messages: [TranscriptMessage], window: Window, liveText: String?, receipts: [TranscriptReceipt]? = nil, workFacts: [TranscriptWorkFact]? = nil, preferenceCalls: [PreferenceCall]? = nil, searchSetups: [SearchSetupMark]? = nil, lastRun: String? = nil) {
    self.entryIds = entryIds
    self.messages = messages
    self.window = window
    self.liveText = liveText
    self.receipts = receipts
    self.workFacts = workFacts
    self.preferenceCalls = preferenceCalls
    self.searchSetups = searchSetups
    self.lastRun = lastRun
  }

  var settled: TranscriptPage {
    TranscriptPage(entryIds: entryIds, messages: messages, window: window, liveText: nil, receipts: receipts, workFacts: workFacts,
                   preferenceCalls: preferenceCalls, searchSetups: searchSetups, lastRun: lastRun)
  }

  static func decode(_ body: Data, view: TranscriptView = .standard) -> TranscriptPage? {
    let decoder = JSONDecoder()
    guard let bodies = try? decoder.decode(Bodies.self, from: body) else { return nil }
    let window = bodies.data.window
    let entryIds = bodies.data.entries.map { $0.id.text }
    let results = bodies.data.entries.flatMap { $0.model ?? [] }.reduce(into: [String: Message]()) { found, message in
      if message.role == "toolResult", let id = message.toolCallId { found[id] = message }
    }
    var messages: [TranscriptMessage] = []
    var outputCalls: Set<String> = []
    var workFacts: [TranscriptWorkFact] = []
    var currentRun: String?
    for (entryId, entry) in zip(entryIds, bodies.data.entries) {
      if let run = entry.runId { currentRun = run }
      if entry.kind == "pi.reset" || entry.kind == "botroom.input" && (entry.data?.coordinator == true || entry.data?.continues == true) { continue }
      if view == .nerd, entry.kind == "botroom.input", let run = entry.runId {
        workFacts.append(.init(id: "input-" + entryId, runId: run, kind: .input, callId: nil, name: nil,
                               date: entry.model?.first?.timestamp.map { Date(timeIntervalSince1970: $0 / 1000) }, outcome: nil))
      }
      let firstRow = messages.count
      for (index, message) in (entry.model ?? []).enumerated() {
        if var row = message.row(id: message.messageTarget.map { "\($0.entryId)/\($0.messageIndex)" } ?? "\(entryId)/\(index)", entryId: entryId, runId: entry.runId ?? currentRun, retryOf: entry.data?.edited == true ? nil : entry.data?.retryOf, replyTo: entry.data?.replyTo) {
          if row.speaker == .bot { row.media = entry.media } else { row.attachments = entry.data?.attachments }
          if row.speaker == .person, entry.data?.edited == true { row.editOf = entry.data?.retryOf }
          messages.append(row)
        }
        if view == .nerd, message.role == "toolResult", let id = message.toolCallId {
          workFacts.append(.init(id: "result-" + entryId + "/" + String(index), runId: currentRun, kind: .result, callId: id, name: nil, date: nil, outcome: message.workOutcome))
        }
        if message.role == "assistant", case .parts(let parts) = message.content {
          for call in parts where call.type == "toolCall" {
            if view == .nerd, let id = call.id {
              workFacts.append(.init(id: "call-" + id, runId: entry.runId ?? currentRun, kind: .call, callId: id, name: call.name, date: nil, outcome: nil))
            }
            guard let id = call.id, let result = results[id], let output = TranscriptOutput.accepted(call: call, result: result),
                  outputCalls.insert(id).inserted else { continue }
            var row = TranscriptMessage(id: "\(entryId)/\(index)/output-\(id)", entryId: entryId, speaker: .bot,
                                        text: output.title, date: message.timestamp.map { Date(timeIntervalSince1970: $0 / 1000) }, runId: entry.runId)
            row.output = output
            messages.append(row)
          }
        }
      }
      if let journal = entry.journalEntryId {
        let rows = messages.indices[firstRow...]
        let named = entry.kind == "botroom.input" ? rows.first : rows.last { messages[$0].speaker == .bot && messages[$0].output == nil }
        if let named { messages[named].journalId = journal }
      }
    }
    let shownEntries = bodies.data.entries.filter { $0.kind != "pi.reset" }
    let calls = PreferenceCall.all(in: shownEntries.flatMap { $0.model ?? [] })
    var run: String?
    let setups = SearchSetupMark.all(in: shownEntries.map { entry in
      if let id = entry.runId { run = id }
      return (run: run, messages: entry.model ?? [])
    })
    return TranscriptPage(
      entryIds: entryIds, messages: messages,
      window: Window(start: window.start, total: window.total, firstId: window.firstId?.text, lastId: window.lastId?.text,
                     hasEarlier: window.hasEarlier, hasLater: window.hasLater),
      liveText: bodies.data.docs?.live?.text, receipts: bodies.data.receipts, workFacts: view == .nerd ? workFacts : nil,
      preferenceCalls: calls.isEmpty ? nil : calls, searchSetups: setups.isEmpty ? nil : setups, lastRun: currentRun)
  }

  struct Bodies: Decodable {
    struct FlexId: Decodable {
      let text: String
      init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let string = try? c.decode(String.self) { text = string }
        else if let number = try? c.decode(Int.self) { text = String(number) }
        else if let dbl = try? c.decode(Double.self), dbl.isFinite, dbl.rounded() == dbl { text = String(Int(dbl)) }
        else { throw DecodingError.typeMismatch(String.self, .init(codingPath: decoder.codingPath, debugDescription: "Expected string or integer id")) }
      }
    }
    struct WindowBody: Decodable {
      let start: Int
      let total: Int
      let firstId: FlexId?
      let lastId: FlexId?
      let hasEarlier: Bool
      let hasLater: Bool
    }
    struct Data: Decodable {
      let entries: [Entry]
      let window: WindowBody
      let docs: Docs?
      let receipts: [TranscriptReceipt]?
      enum CodingKeys: CodingKey { case entries, window, docs, receipts }
      init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        entries = try fields.decode([Entry].self, forKey: .entries)
        window = try fields.decode(WindowBody.self, forKey: .window)
        docs = try fields.decodeIfPresent(Docs.self, forKey: .docs)
        receipts = try? fields.decodeIfPresent([TranscriptReceipt].self, forKey: .receipts)
      }
    }
    struct Entry: Decodable {
      struct Input: Decodable {
        let runId: String?
        let retryOf: String?
        let edited: Bool?
        let coordinator: Bool?
        let continues: Bool?
        let replyTo: QuotedMessage?
        let attachments: [MessageAttachment]?
        enum CodingKeys: CodingKey { case runId, retryOf, edited, coordinator, continues, replyTo, attachments }
        init(from decoder: Decoder) throws {
          let c = try decoder.container(keyedBy: CodingKeys.self)
          runId = try? c.decodeIfPresent(String.self, forKey: .runId)
          retryOf = try? c.decodeIfPresent(String.self, forKey: .retryOf)
          edited = try? c.decodeIfPresent(Bool.self, forKey: .edited)
          coordinator = try? c.decodeIfPresent(Bool.self, forKey: .coordinator)
          continues = try? c.decodeIfPresent(Bool.self, forKey: .continues)
          replyTo = try? c.decodeIfPresent(QuotedMessage.self, forKey: .replyTo)
          attachments = try? c.decodeIfPresent([MessageAttachment].self, forKey: .attachments)
        }
      }
      let id: FlexId
      let kind: String?
      let model: [Message]?
      let data: Input?
      let journalEntryId: String?
      let media: [String: String]?
      var runId: String? {
        if let runId = data?.runId, !runId.isEmpty { return runId }
        guard let journal = journalEntryId else { return nil }
        for prefix in ["reply-", "message-"] where journal.hasPrefix(prefix) { return String(journal.dropFirst(prefix.count)) }
        return nil
      }
      enum CodingKeys: String, CodingKey { case id, model, data, journalEntryId, media, kind }
      init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(FlexId.self, forKey: .id)
        kind = try? c.decodeIfPresent(String.self, forKey: .kind)
        model = try? c.decodeIfPresent([Message].self, forKey: .model)
        data = try? c.decodeIfPresent(Input.self, forKey: .data)
        journalEntryId = try? c.decodeIfPresent(String.self, forKey: .journalEntryId)
        media = try? c.decodeIfPresent([String: String].self, forKey: .media)
      }
    }
    struct Docs: Decodable {
      let live: Live?
      enum CodingKeys: String, CodingKey { case live = "pi.live" }
      struct Live: Decodable {
        struct Generation: Decodable { let message: Message? }
        let generation: Generation?
        var text: String? {
          let words = generation?.message?.words ?? ""
          return words.isEmpty ? nil : words
        }
      }
    }
    let data: Data
  }

  struct Message: Decodable {
    let role: String?
    let content: Content?
    let errorMessage: String?
    let failure: Failure?
    let model: String?
    let timestamp: Double?
    let messageTarget: MessageReference?
    let toolCallId: String?
    let isError: Bool?
    let quiet: Bool?
    let scriptless: Bool?

    enum CodingKeys: String, CodingKey { case role, content, errorMessage, failure, timestamp, model, messageTarget, toolCallId, isError, quiet, scriptless }

    init(from decoder: Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      model = try? c.decodeIfPresent(String.self, forKey: .model)
      role = try? c.decodeIfPresent(String.self, forKey: .role)
      content = try? c.decodeIfPresent(Content.self, forKey: .content)
      errorMessage = try? c.decodeIfPresent(String.self, forKey: .errorMessage)
      failure = try? c.decodeIfPresent(Failure.self, forKey: .failure)
      timestamp = try? c.decodeIfPresent(Double.self, forKey: .timestamp)
      messageTarget = try? c.decodeIfPresent(MessageReference.self, forKey: .messageTarget)
      toolCallId = try? c.decodeIfPresent(String.self, forKey: .toolCallId)
      quiet = try? c.decodeIfPresent(Bool.self, forKey: .quiet)
      scriptless = try? c.decodeIfPresent(Bool.self, forKey: .scriptless)
      isError = try? c.decodeIfPresent(Bool.self, forKey: .isError)
    }

    struct Failure: Decodable { let kind: String?; let text: String }

    enum Content: Decodable {
      case text(String)
      case parts([Part])
      struct Part: Decodable { let type: String?; let text: String?; let id: String?; let name: String? }
      init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let text = try? c.decode(String.self) { self = .text(text) } else { self = .parts((try? c.decode([Part].self)) ?? []) }
      }
    }

    var moment: Date? { timestamp.map { Date(timeIntervalSince1970: $0 / 1000) } }

    var words: String {
      switch content {
      case .text(let text): text
      case .parts(let parts): parts.compactMap { $0.type == "text" ? $0.text : nil }.joined(separator: "\n")
      case nil: ""
      }
    }

    var textParts: [String] {
      switch content {
      case .text(let text): [text]
      case .parts(let parts): parts.compactMap { $0.type == "text" ? $0.text : nil }
      case nil: []
      }
    }

    private func failed(_ raw: String, id: String, entryId: String, runId: String?, retryOf: String?) -> TranscriptMessage {
      var message = TranscriptMessage(id: id, entryId: entryId, speaker: .bot, text: "", failure: failure?.text ?? raw, date: moment, runId: runId, model: model, retryOf: retryOf)
      if failure != nil { message.failureDetail = raw }
      message.failureKind = failure?.kind
      return message
    }

    func row(id: String, entryId: String, runId: String?, retryOf: String?, replyTo: QuotedMessage? = nil) -> TranscriptMessage? {
      let date = timestamp.map { Date(timeIntervalSince1970: $0 / 1000) }
      let said = words.trimmingCharacters(in: .whitespacesAndNewlines)
      switch role {
      case "user":
        return said.isEmpty ? nil : TranscriptMessage(id: id, entryId: entryId, speaker: .person, text: words, date: date, runId: runId, model: model, retryOf: retryOf, reference: messageTarget, replyTo: replyTo)
      case "assistant":
        if quiet == true {
          guard let errorMessage, !errorMessage.isEmpty else { return nil }
          return failed(errorMessage, id: id, entryId: entryId, runId: runId, retryOf: retryOf)
        }
        if let errorMessage, !errorMessage.isEmpty, said.isEmpty {
          return failed(errorMessage, id: id, entryId: entryId, runId: runId, retryOf: retryOf)
        }
        return said.isEmpty ? nil : TranscriptMessage(id: id, entryId: entryId, speaker: .bot, text: words, date: date, runId: runId, model: model, retryOf: retryOf, reference: messageTarget)
      default:
        return nil
      }
    }
  }
}

public enum TranscriptRead: Sendable, Equatable {
  case page(TranscriptPage)
  case staleCursor
  case signedOut, missing, failed
}

public enum TranscriptCursor: Sendable, Equatable {
  case tail
  case before(String)
  case after(String)
  case entry(String)
  case journal(String)
}

public struct TranscriptClient: Sendable {
  let http: HTTPClient
  public static var pageSize: Int {
    #if DEBUG
    let override = UserDefaults.standard.integer(forKey: "BotroomTranscriptPageSize")
    if override > 0 { return override }
    #endif
    return 100
  }
  public init(http: HTTPClient = URLSessionHTTPClient()) { self.http = http }

  public func read(_ address: BotroomAddress, cookie: String, chatId: String, cursor: TranscriptCursor, limit: Int = TranscriptClient.pageSize, view: TranscriptView = .standard) async -> TranscriptRead {
    var path = URLComponents()
    path.path = "/api/v1/chats/\(chatId)/transcript"
    var query = [URLQueryItem(name: "view", value: view.rawValue)]
    if case .journal = cursor {} else { query.append(URLQueryItem(name: "limit", value: String(limit))) }
    switch cursor {
    case .tail: break
    case .journal(let id): query.append(URLQueryItem(name: "journal", value: id))
    case .before(let id): query.append(URLQueryItem(name: "before", value: id))
    case .after(let id): query.append(URLQueryItem(name: "after", value: id))
    case .entry(let id): query.append(URLQueryItem(name: "entry", value: id))
    }
    path.queryItems = query
    path.percentEncodedQuery = path.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    guard let suffix = path.string, let url = URL(string: address.originHeader + suffix) else { return .failed }
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    let result: HTTPResult
    do { result = try await http.send(request) } catch { return .failed }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let body):
      return TranscriptPage.decode(body, view: view).map(TranscriptRead.page) ?? .failed
    case .botroomError(let status, let code, _):
      if status == 401 || code == "auth_required" { return .signedOut }
      if status == 409 { return .staleCursor }
      return status == 404 ? .missing : .failed
    case .notBotroom, .authError:
      return .failed
    }
  }
}

public struct CardSlot: Hashable, Sendable {
  public let id: String
  public let at: Date?

  public init(id: String, at: Date?) {
    self.id = id
    self.at = at
  }
}

extension TranscriptMessage {
  private var lostRequest: Bool {
    failureKind == "restart" || (failureKind == nil && failureDetail?.localizedCaseInsensitiveContains("original model request may have been sent") == true)
  }

  func continuing(_ cause: TranscriptMessage?) -> TranscriptMessage {
    guard lostRequest, let cause, let reason = cause.failure else { return self }
    var joined = self
    joined.failure = reason
    joined.failureKind = cause.failureKind
    joined.failureDetail = [cause.failureDetail, failureDetail].compactMap { $0 }.joined(separator: "\n")
    return joined
  }
}

public enum TranscriptRow: Identifiable, Hashable, Sendable {
  case day(Date, before: String)
  case message(TranscriptMessage)
  case work(TranscriptWork)
  case card(String)

  public var id: String {
    switch self {
    case .day(_, let before): "day-\(before)"
    case .message(let message): message.id
    case .work(let work): work.id
    case .card(let id): "card-\(id)"
    }
  }

  public static func rows(_ messages: [TranscriptMessage], calendar: Calendar, workFacts: [TranscriptWorkFact] = [], cards: [CardSlot] = []) -> [TranscriptRow] {
    var rows: [TranscriptRow] = []
    rows.reserveCapacity(messages.count + 8)
    let summaries = TranscriptWork.summaries(messages: messages, facts: workFacts)
    let lastReplies = messages.filter { $0.speaker == .bot && $0.output == nil }.reduce(into: [String: String]()) { found, message in
      if let run = message.runId { found[run] = message.id }
    }
    var previous: Date?
    var waiting = cards.filter { $0.at != nil }.sorted { $0.at! < $1.at! }[...]
    var before: TranscriptMessage?
    for current in messages {
      let message = current.continuing(before)
      if message != current, let cause = rows.lastIndex(where: { $0.id == before?.id }) { rows.remove(at: cause) }
      before = message
      if message.speaker == .person && message.retryOf != nil { continue }
      if let date = message.date {
        while let next = waiting.first, next.at! < date {
          rows.append(.card(next.id))
          waiting = waiting.dropFirst()
        }
      }
      if let date = message.date {
        if previous.map({ !calendar.isDate($0, inSameDayAs: date) || date.timeIntervalSince($0) > 3600 }) ?? true {
          rows.append(.day(date, before: message.id))
        }
        previous = date
      }
      if let run = message.runId, lastReplies[run] == message.id, let work = summaries[run] { rows.append(.work(work)) }
      rows.append(.message(message))
    }
    rows += waiting.map { .card($0.id) }
    rows += cards.filter { $0.at == nil }.map { .card($0.id) }
    return rows
  }
}

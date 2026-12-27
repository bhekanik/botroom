import BotroomContract
import Foundation
import CoreFoundation
import Observation

public struct TranscriptReceipt: Codable, Equatable, Sendable {
  public let id: Int
  public let messageKey: String

  public var message: MessageReference? { Self.message(messageKey) }

  static func message(_ key: String) -> MessageReference? {
    guard let data = key.data(using: .utf8), let parts = try? JSONSerialization.jsonObject(with: data) as? [Any],
          parts.count == 2, let index = parts[1] as? NSNumber,
          CFGetTypeID(index) != CFBooleanGetTypeID(), index.doubleValue.isFinite,
          index.doubleValue.rounded() == index.doubleValue, index.doubleValue >= 0, index.doubleValue <= 9_007_199_254_740_991 else { return nil }
    let entry: String
    if let value = parts[0] as? String, !value.isEmpty { entry = value }
    else if let number = parts[0] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
            number.doubleValue.isFinite, number.doubleValue.rounded() == number.doubleValue,
            abs(number.doubleValue) <= 9_007_199_254_740_991 { entry = number.stringValue }
    else { return nil }
    return MessageReference(entryId: entry, messageIndex: index.intValue)
  }
}

@MainActor @Observable
public final class ConversationAttention {
  public private(set) var divider: MessageReference?
  public private(set) var earlier: MessageReference?
  public private(set) var revision = 0
  public private(set) var readFailed = false
  public private(set) var receiptFailed = false
  public let chatId: String
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let onReceipt: @MainActor ([Int]) -> Void
  private var context: String?
  private var unread: [TranscriptReceipt] = []
  public private(set) var received: [TranscriptReceipt] = []
  var known: [TranscriptReceipt] { received + unread }
  private var unreadFailures: Set<Int> = []
  private var unreadCount = 0
  private var confirmed: Set<Int> = []
  private var active = false
  private var invalidated = false
  private var generation = 0
  private var reading = false
  private var writing = false
  private var readAgain = false
  private var prepared = false
  private var pendingVisible: Set<String> = []
  private var pendingPageReceipts: [Int: TranscriptReceipt] = [:]
  private var pendingThrough: Int?
  private var readingThrough = false
  private var visitPrepared = false
  private var newestAtVisit = 0
  private var seen: Set<String> = []
  private var initialVisible: Set<String>?
  private var viewMeasured = false
  private var reachedFirstUnread = false
  private var window: TranscriptWindow?
  @ObservationIgnored var snapshot: () -> AttentionSnapshot? = { nil }

  func preview(window: TranscriptWindow?, receipts: [TranscriptReceipt]) {
    guard active, !invalidated, isCurrent(), !visitPrepared, !reachedFirstUnread, let window,
          let preview = snapshot()?.unreadPreview(chatId: chatId, receipts: receipts) else { return }
    unread = preview.replies
    unreadCount = preview.count
    placeDivider(in: window)
  }

  private func placeDivider(in window: TranscriptWindow) {
    let loaded = Set(window.messages.map(\.id))
    let targets = unread.compactMap(\.message)
    divider = targets.first { loaded.contains(Self.key($0)) }
    earlier = divider == targets.first ? nil : targets.first
    newestAtVisit = unread.map(\.id).max() ?? 0
    reachedFirstUnread = firstUnread.map { seen.contains(Self.key($0)) } ?? false
  }

  public init(chatId: String, address: BotroomAddress, cookie: String, http: any HTTPClient = URLSessionHTTPClient(),
              isCurrent: @escaping @MainActor () -> Bool = { true }, onSignedOut: @escaping @MainActor () -> Void = {},
              onReceipt: @escaping @MainActor ([Int]) -> Void = { _ in }) {
    self.chatId = chatId
    self.address = address
    self.cookie = cookie
    self.http = http
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    self.onReceipt = onReceipt
  }

  public func prepareVisit() {
    guard !invalidated, isCurrent(), !active else { return }
    active = true
    prepared = true
    resetVisit()
  }

  private func resetVisit() {
    context = nil
    visitPrepared = false
    unread = []
    unreadCount = 0
    divider = nil
    earlier = nil
    confirmed = []
    pendingVisible = []
    pendingPageReceipts = [:]
    newestAtVisit = 0
    seen = []
    initialVisible = nil
    viewMeasured = false
    reachedFirstUnread = false
  }

  public func open(window: TranscriptWindow?) async {
    guard !invalidated, isCurrent() else { return }
    let wasPrepared = prepared
    prepared = false
    active = true
    if !wasPrepared { resetVisit() }
    self.window = window
    await refresh(window: window)
  }

  public func close() {
    active = false
    prepared = false
    generation &+= 1
    readAgain = false
    context = nil
    pendingVisible = []
    pendingPageReceipts = [:]
  }

  public func invalidate() { close(); pendingThrough = nil; invalidated = true }

  public func refresh(window: TranscriptWindow?, onlyIfWindowChanged: Bool = false) async {
    guard active, !invalidated, isCurrent() else { return }
    if onlyIfWindowChanged, prepared || (self.window?.firstId == window?.firstId && self.window?.lastId == window?.lastId) { return }
    self.window = window
    guard !reading else { readAgain = true; return }
    reading = true
    repeat {
      readAgain = false
      let expected = generation
      guard let path = path(window: self.window?.firstId) else { break }
      let result = await request(path)
      guard expected == generation, active, !invalidated, isCurrent(), !Task.isCancelled else { break }
      guard case .ok(let data) = result,
            let response = try? JSONDecoder().decode(Components.Schemas.AttentionEnvelope.self, from: data),
            !response.data.context.isEmpty,
            response.data.unread.allSatisfy({ $0.chatId == chatId && $0.eventId > 0 }),
            response.data.received.allSatisfy({ $0.chatId == chatId && $0.eventId > 0 }) else {
        signedOut(result)
        context = nil
        readFailed = true
        break
      }
      if context != response.data.context { confirmed = [] }
      context = response.data.context
      unread = response.data.unread.map { TranscriptReceipt(id: $0.eventId, messageKey: $0.messageKey) }
      unreadFailures = Set(response.data.unread.filter { $0.kind == "failure" }.map(\.eventId))
      received = response.data.received.map { TranscriptReceipt(id: $0.eventId, messageKey: $0.messageKey) }
      unreadCount = response.data.chats.first { $0.chatId == chatId }?.unread ?? 0
      if !visitPrepared, let window = self.window {
        if !reachedFirstUnread { placeDivider(in: window) }
        visitPrepared = true
      }
      readFailed = false
      revision &+= 1
    } while readAgain && active
    reading = false
    if readAgain, active, !invalidated { Task { await refresh(window: self.window) } }
    await flushReadThrough(allowContextRetry: false)
    if active, !invalidated, isCurrent(), context != nil, !pendingVisible.isEmpty {
      await flushPendingVisible(allowContextRetry: false)
    }
  }

  func locate(_ id: Int) async -> TranscriptReceipt? {
    guard !invalidated, isCurrent(), let path = path(window: nil), case .ok(let data) = await request(path), !invalidated, isCurrent(),
          let response = try? JSONDecoder().decode(Components.Schemas.AttentionEnvelope.self, from: data) else { return nil }
    let events = response.data.unread.map { ($0.chatId, TranscriptReceipt(id: $0.eventId, messageKey: $0.messageKey)) }
      + response.data.received.map { ($0.chatId, TranscriptReceipt(id: $0.eventId, messageKey: $0.messageKey)) }
    return events.first { $0.0 == chatId && $0.1.id == id }?.1
  }

  private func path(window first: String?) -> String? {
    var components = URLComponents()
    components.path = "/api/v1/attention"
    components.queryItems = [URLQueryItem(name: "chat", value: chatId)]
    if let first { components.queryItems?.append(URLQueryItem(name: "window", value: first)) }
    return components.string
  }

  private var firstUnread: MessageReference? { earlier ?? divider }

  private static func key(_ message: MessageReference) -> String { "\(message.entryId)/\(message.messageIndex)" }

  public var needsInitialMeasurement: Bool { active && !viewMeasured && firstUnread != nil }

  public func previewVisible(_ ids: Set<String>) {
    guard needsInitialMeasurement, initialVisible != ids else { return }
    initialVisible = ids
  }

  public var earlierUnreadCount: Int {
    guard viewMeasured || initialVisible != nil, !reachedFirstUnread, let firstUnread else { return 0 }
    let visible = initialVisible ?? seen
    guard !visible.contains(Self.key(firstUnread)) else { return 0 }
    let elsewhere = unread.count { receipt in
      receipt.id > newestAtVisit || confirmed.contains(receipt.id) || receipt.message.map { visible.contains(Self.key($0)) } == true
    }
    return max(0, unreadCount - elsewhere)
  }

  public func showFirstUnread() -> MessageReference? {
    guard let target = firstUnread else { return nil }
    divider = target
    earlier = nil
    reachedFirstUnread = true
    return target
  }

  public func readAll() async {
    guard !invalidated, isCurrent(), let newest = unread.map(\.id).max() else { return }
    pendingThrough = newest
    await flushReadThrough(allowContextRetry: true)
  }

  private func flushReadThrough(allowContextRetry: Bool) async {
    guard !readingThrough, !invalidated, isCurrent(), let context, let through = pendingThrough else { return }
    readingThrough = true
    let ids = unread.map(\.id).filter { $0 <= through }
    let failures = unreadFailures.filter { $0 <= through }.sorted()
    let result = await sendReadThrough(through, failures: failures, context: context)
    readingThrough = false
    guard !invalidated, isCurrent() else { return }
    if case .ok = result {
      if pendingThrough == through { pendingThrough = nil }
      confirmed.formUnion(ids)
      receiptFailed = false
      revision &+= 1
      onReceipt(ids)
      return
    }
    signedOut(result)
    receiptFailed = true
    guard case .botroomError(let status, _, _) = result, status == 409, self.context == context else { return }
    self.context = nil
    if allowContextRetry { await refresh(window: window) }
  }

  private func sendReadThrough(_ through: Int, failures: [Int], context: String) async -> ServerReply {
    guard let body = try? JSONEncoder().encode(Components.Schemas.AttentionReadThroughInput(chatId: chatId, context: context, through: through)) else {
      return .notBotroom(status: 0)
    }
    var result = await request("/api/v1/attention/read-through", body: body)
    for start in stride(from: 0, to: failures.count, by: 100) {
      guard case .ok = result else { return result }
      let ids = Array(failures[start..<min(start + 100, failures.count)])
      guard let body = try? JSONEncoder().encode(Components.Schemas.AttentionReceiptInput(chatId: chatId, context: context, eventIds: ids)) else {
        return .notBotroom(status: 0)
      }
      result = await request("/api/v1/attention/receipts", body: body)
    }
    return result
  }

  public func recordVisible(_ messageIDs: Set<String>, pageReceipts: [TranscriptReceipt], allowed: Bool) async {
    guard allowed, active, !invalidated, isCurrent() else { return }
    if !viewMeasured { viewMeasured = true; initialVisible = nil }
    if !messageIDs.isSubset(of: seen) { seen.formUnion(messageIDs) }
    if !reachedFirstUnread, let firstUnread, messageIDs.contains(Self.key(firstUnread)) { reachedFirstUnread = true }
    guard !messageIDs.isEmpty else { return }
    pendingVisible.formUnion(messageIDs)
    for receipt in pageReceipts where receipt.id > 0 { pendingPageReceipts[receipt.id] = receipt }
    guard !writing, context != nil else { return }
    await flushPendingVisible(allowContextRetry: true)
  }

  private func flushPendingVisible(allowContextRetry: Bool) async {
    guard active, !invalidated, isCurrent(), !writing else { return }
    writing = true
    defer { writing = false }
    while active, !invalidated, isCurrent(), !Task.isCancelled, let context, !pendingVisible.isEmpty {
      let messageIDs = pendingVisible
      pendingVisible = []
      let listed = Set(unread.map(\.id))
      let truncated = unreadCount > listed.count
      let receipts = known + Array(pendingPageReceipts.values)
      var matched: [Int: String] = [:]
      for receipt in receipts {
        guard !confirmed.contains(receipt.id), receipt.id > 0, receipt.id <= 9_007_199_254_740_991,
              let target = receipt.message else { continue }
        let key = "\(target.entryId)/\(target.messageIndex)"
        guard messageIDs.contains(key), truncated || listed.contains(receipt.id) else { continue }
        matched[receipt.id] = key
      }
      let sortedIDs = matched.keys.sorted()
      guard !sortedIDs.isEmpty else { continue }
      let ids = Array(sortedIDs.prefix(100))
      for remaining in sortedIDs.dropFirst(100) {
        if let key = matched[remaining] { pendingVisible.insert(key) }
      }
      let input = Components.Schemas.AttentionReceiptInput(chatId: chatId, context: context, eventIds: ids)
      guard let body = try? JSONEncoder().encode(input) else { break }
      let expected = generation
      let result = await request("/api/v1/attention/receipts", body: body)
      guard expected == generation, active, !invalidated, isCurrent(), !Task.isCancelled, self.context == context else { return }
      if case .ok(let data) = result,
         let response = try? JSONDecoder().decode(Components.Schemas.AttentionSavedEnvelope.self, from: data), response.data.saved {
        confirmed.formUnion(ids)
        for id in ids { pendingPageReceipts.removeValue(forKey: id) }
        receiptFailed = false
        revision &+= 1
        onReceipt(ids)
      } else {
        signedOut(result)
        receiptFailed = true
        if case .botroomError(let status, _, _) = result, status == 409 {
          if allowContextRetry { pendingVisible.formUnion(messageIDs) }
          self.context = nil
          writing = false
          await refresh(window: window)
          return
        }
        break
      }
    }
  }

  private func signedOut(_ result: ServerReply) {
    if case .botroomError(let status, _, _) = result, status == 401 { onSignedOut() }
  }

  private func request(_ path: String, body: Data? = nil) async -> ServerReply {
    guard let url = URL(string: address.originHeader + path) else { return .notBotroom(status: 0) }
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    if let body {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
      request.httpBody = body
    }
    do {
      let result = try await http.send(request)
      return ServerReply.v1(status: result.status, body: result.body)
    } catch { return .notBotroom(status: 0) }
  }
}

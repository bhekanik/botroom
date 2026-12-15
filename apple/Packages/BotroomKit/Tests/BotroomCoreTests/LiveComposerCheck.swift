import BotroomContract
import Foundation
import Testing
@testable import BotroomCore

actor LoseSubmitAnswer: HTTPClient {
  let http = URLSessionHTTPClient()
  private(set) var posts = 0
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let result = try await http.send(request)
    if request.httpMethod == "POST", request.url?.path.hasSuffix("/messages") == true {
      posts += 1
      if posts == 1 { throw .unreachable }
    }
    return result
  }
}

@MainActor
@Suite struct LiveComposerCheck {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["N2B_LIVE_ACCOUNT_FILE"] != nil))
  func aLostAnswerRecoversExactlyOneRealMessage() async throws {
    struct Credentials: Decodable { let email: String; let password: String; let origin: String }
    let file = try #require(ProcessInfo.processInfo.environment["N2B_LIVE_ACCOUNT_FILE"])
    let credentials = try JSONDecoder().decode(Credentials.self, from: Data(contentsOf: URL(filePath: file)))
    let address = try BotroomAddress.parse(credentials.origin)
    let auth = AuthClient()
    guard case .signedIn(_, let cookie) = await auth.signIn(address, email: credentials.email, password: credentials.password) else {
      Issue.record("The live test account could not sign in."); return
    }
    let http = URLSessionHTTPClient()
    func post<T: Encodable>(_ path: String, _ value: T) async throws -> HTTPResult {
      var request = URLRequest(url: address.url(path))
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
      request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
      request.httpBody = try JSONEncoder().encode(value)
      return try await http.send(request)
    }
    let name = "N2b Probe \(UUID().uuidString.prefix(6))"
    let created = try await post("/api/v1/bots", Components.Schemas.BotCreate(instructions: "Follow the exact user request. Do not shorten numeric sequences.", name: name))
    guard created.status == 201 || created.status == 200,
          let bot = try? JSONDecoder().decode(Components.Schemas.BotDetailEnvelope.self, from: created.body).data else {
      Issue.record("The live probe bot could not be created (HTTP \(created.status))."); return
    }
    enum ProbeFailure: Error { case openDesk }
    var failure: (any Error)?
    do {
      let lossy = LoseSubmitAnswer()
      let commands = CommandClient(http: lossy)
      guard case .opened(let chatId) = await commands.openDesk(address, cookie: cookie, botId: bot.id) else {
        throw ProbeFailure.openDesk
      }
      let base = FileManager.default.temporaryDirectory.appending(path: "live-composer-\(UUID().uuidString)")
      let composer = ComposerStore(botId: bot.id, address: address, cookie: cookie, partition: "probe", client: commands,
                                   storageBase: base, chatId: { chatId }, openChat: { nil }, window: { nil })
      defer { composer.invalidate() }
      let words = "Reply with exactly N2B-\(UUID().uuidString)."
      composer.draft = words
      await composer.send(working: false)
      #expect(await lossy.posts == 1)
      let sendNotice = composer.notice
      #expect(sendNotice == nil)
      let ledger = CommandLedger(partition: "probe", base: base)
      let entry = try #require(ledger.load().first)
      #expect(entry.state == .accepted)
      var terminal = false
      for _ in 0..<30 {
        if case .receipt(let receipt) = await commands.readOperation(address, cookie: cookie, operationId: entry.id), receipt.isTerminal {
          terminal = true
          break
        }
        try await Task.sleep(for: .seconds(1))
      }
      #expect(terminal)
      let transcript = await TranscriptClient().read(address, cookie: cookie, chatId: chatId, cursor: .tail)
      if case .page(let page) = transcript {
        #expect(page.messages.filter { $0.speaker == .person && $0.text == words }.count == 1)
        #expect(page.messages.contains { $0.speaker == .bot })
        composer.settle(with: TranscriptWindow(page: page))
        let messageSettled = composer.outgoing.isEmpty
        #expect(messageSettled)
        print("N2b live check: one POST, one person message, a terminal operation, and a bot reply.")
      } else { Issue.record("The live probe transcript could not be read.") }
      if let runId = entry.runId {
        let details = await commands.details(address, cookie: cookie, runId: runId)
        #expect(details != .failed)
        let terminalStop = await commands.stop(address, cookie: cookie, runId: runId, operationId: CommandClient.newOperationId())
        #expect(terminalStop == .receipt(status: "already_terminal"))
      }
      composer.draft = "Count from 1 to 20000, one number per line. Do not skip any numbers."
      await composer.send(working: false)
      let running = try #require(ledger.load().last)
      composer.draft = "Add the word STEERED before the count, then continue the complete count from 1 to 20000."
      await composer.send(working: true)
      let steering = try #require(ledger.load().last)
      #expect(running.runId == steering.runId)
      #expect(steering.id != running.id)
      var sawLiveReply = false
      let liveStart = ContinuousClock.now
      let liveDeadline = liveStart + .seconds(30)
      print("N2b live check: waiting for growing reply, run \(steering.runId ?? "missing"), operation \(steering.id).")
      while ContinuousClock.now < liveDeadline {
        if case .page(let page) = await TranscriptClient().read(address, cookie: cookie, chatId: chatId, cursor: .tail) {
          if page.liveText != nil {
            sawLiveReply = true
            print("N2b live check: growing reply observed after \(liveStart.duration(to: .now)).")
            break
          }
        }
        try await Task.sleep(for: .milliseconds(250))
      }
      if !sawLiveReply, case .receipt(let receipt) = await commands.readOperation(address, cookie: cookie, operationId: steering.id) {
        print("N2b live check: no growing reply within 30 seconds, execution \(receipt.execution).")
      }
      #expect(sawLiveReply)
      await composer.stop()
      let stopNotice = composer.notice
      #expect(stopNotice == nil)
      let runId = try #require(steering.runId)
      let stopped = try await post("/api/v1/runs/\(runId)/stop", Components.Schemas.RunStop(operationId: CommandClient.newOperationId()))
      let stopEnvelope = try #require(JSONSerialization.jsonObject(with: stopped.body) as? [String: Any])
      let stopData = try #require(stopEnvelope["data"] as? [String: Any])
      #expect(stopData["runStatus"] as? String == "cancelled")
      #expect(await lossy.posts == 3)
      if running.runId == steering.runId, sawLiveReply, stopData["runStatus"] as? String == "cancelled" {
        print("N2b live check: growing reply observed, steering shared the active run, and Stop cancelled it.")
      }
    } catch { failure = error }
    let deleted = try? await post("/api/v1/bots/\(bot.id)/delete", Components.Schemas.BotDelete(confirmName: name))
    #expect(deleted?.status == 200)
    await auth.signOut(address, cookie: cookie)
    if let failure { throw failure }
  }
}

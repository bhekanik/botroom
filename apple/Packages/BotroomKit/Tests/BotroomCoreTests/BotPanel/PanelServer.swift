import Foundation
import Testing
@testable import BotroomCore

actor PanelServer: HTTPClient {
  enum Answer: Sendable { case reply(HTTPResult), lost }

  private var answers: [String: [Answer]]
  private var holding: Set<String>
  private var held: CheckedContinuation<Void, Never>?
  private(set) var requests: [URLRequest] = []

  init(_ answers: [String: [Answer]], holding: Set<String> = []) { self.answers = answers; self.holding = holding }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    let key = "\(request.httpMethod ?? "GET") \(request.url?.path ?? "")"
    if holding.contains(key) { await withCheckedContinuation { held = $0 } }
    guard var list = answers[key], let next = list.first else { throw .unreachable }
    if list.count > 1 { list.removeFirst(); answers[key] = list }
    switch next {
    case .reply(let result): return result
    case .lost: throw .unreachable
    }
  }

  func waitForHold() async { while held == nil { await Task.yield() } }
  func release() { held?.resume(); held = nil }

  var posts: [String] { requests.filter { $0.httpMethod == "POST" }.map { $0.url?.path ?? "" } }
  var reads: [String] { requests.filter { $0.httpMethod != "POST" }.map { $0.url?.path ?? "" } }

  func body(_ path: String, _ index: Int = 0) throws -> String {
    let sent = requests.filter { $0.httpMethod == "POST" && $0.url?.path == path }
    try #require(sent.indices.contains(index))
    let object = try JSONSerialization.jsonObject(with: sent[index].httpBody ?? Data())
    return String(decoding: try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]), as: UTF8.self)
  }
}

@MainActor final class PanelDesk {
  var current = true
  var ended = false
  var chat: String? = "chat-1"
  var opened = 0
}

enum PanelFixture {
  static let address = try! BotroomAddress.parse("room.example.com")
  static let workspace = "GET /api/v1/workspace"

  static func ok(_ data: String) -> PanelServer.Answer { .reply(ProfileFixture.ok(data)) }
  static func refused(_ message: String, status: Int = 400) -> PanelServer.Answer { .reply(ProfileFixture.error(status, message)) }
  static let signedOut = PanelServer.Answer.reply(ProfileFixture.unauthorized)

  static func page(mine: Bool = true, work: String = "", schedules: String = "", proposals: String = "", jobs: String = "", cloud: String = "null", workers: String = "",
                   artifacts: String = "", deliveries: String = "", policyCards: String = "") -> PanelServer.Answer {
    ok(#"{"bots":[{"id":"b","name":"Planner","access":{"mine":\#(mine),"owner":"Sam","sharedWith":[]}}],"viewer":{"owner":true},"settings":{"timezone":"Europe/London"},"work":[\#(work)],"schedules":[\#(schedules)],"scheduleProposals":[\#(proposals)],"jobs":[\#(jobs)],"cloud":\#(cloud),"workers":[\#(workers)],"artifacts":[\#(artifacts)],"deliveries":[\#(deliveries)],"policyCards":[\#(policyCards)]}"#)
  }

  @MainActor static func access(_ server: PanelServer) -> PanelAccess { PanelAccess(address: address, cookie: "fixture", http: server) }

  static func schedule(_ id: String, prompt: String = "Plan the week", spec: String = #"{"type":"daily","time":"09:00","timezone":"Europe/London"}"#, enabled: Bool = true, revision: Int = 3,
                       yours: Bool = true, chat: String = "chat-1", extra: String = "") -> String {
    #"{"id":"\#(id)","botId":"b","chatId":"\#(chat)","prompt":"\#(prompt)","spec":\#(spec),"enabled":\#(enabled),"revision":\#(revision),"runsAsYou":\#(yours)\#(extra)}"#
  }

  static func watch(_ id: String, standing: String = #"["mail_archive"]"#, enabled: Bool = true, revision: Int = 3, yours: Bool = true, tool: String = "mail_search") -> String {
    schedule(id, prompt: "Watch", spec: #"{"type":"arrival_watch","source":{"tool":"\#(tool)","args":{"query":{"from":"school@example.com"}}},"label":"Home mail","everyMinutes":60,"standing":\#(standing)}"#,
             enabled: enabled, revision: revision, yours: yours)
  }
}

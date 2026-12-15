import Foundation
@testable import BotroomCore

actor SettingsServer: HTTPClient {
  enum Post: Sendable { case reply(HTTPResult), lost }

  private let page: String
  private var pages: [HTTPResult]
  private var posts: [Post]
  private let holdsPosts: Bool
  private var held: CheckedContinuation<Void, Never>?
  private(set) var requests: [URLRequest] = []

  init(page: String, pages: [HTTPResult], posts: [Post] = [], holdsPosts: Bool = false) {
    self.page = page; self.pages = pages; self.posts = posts; self.holdsPosts = holdsPosts
  }

  var sent: [URLRequest] { requests.filter { $0.httpMethod == "POST" } }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    if request.httpMethod == "POST" {
      let post = posts.isEmpty ? Post.lost : posts.removeFirst()
      if holdsPosts { await withCheckedContinuation { held = $0 } }
      switch post {
      case .reply(let result): return result
      case .lost: throw .unreachable
      }
    }
    switch request.url?.path {
    case page: return pages.count > 1 ? pages.removeFirst() : pages.first ?? ScriptedTranscripts.missing
    case "/api/v1/workspace": return Self.workspace
    case "/api/v1/about-you/export": return Self.ok(##"{"markdown":"# About you\n"}"##)
    default: return ScriptedTranscripts.missing
    }
  }

  func waitForHold() async { while held == nil { await Task.yield() } }
  func release() { held?.resume(); held = nil }

  func body(_ index: Int) throws -> String {
    let object = try JSONSerialization.jsonObject(with: sent[index].httpBody ?? Data())
    return String(decoding: try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]), as: UTF8.self)
  }

  static func ok(_ data: String) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":\#(data),"meta":{"requestId":"fixture","contractVersion":"1"}}"#.utf8))
  }

  static func refusal(_ message: String, status: Int = 400) -> HTTPResult {
    HTTPResult(status: status, headers: [:], body: Data(#"{"error":{"code":"invalid_input","message":"\#(message)","retryable":false,"requestId":"fixture"}}"#.utf8))
  }

  static let workspace = ok(#"""
  {"bots":[{"id":"butler","name":"ButlerBot"},{"id":7}],"chats":[{"id":"chat-1","botId":"butler","title":"ButlerBot"},{"id":"chat-2","botId":"butler","title":""}],
   "models":[{"provider":"openai","id":"gpt-5.5","name":"GPT-5.5"}],"groups":[],"viewer":{"owner":true}}
  """#)
  static let unauthorized = HTTPResult(status: 401, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Sign in again."}}"#.utf8))
}

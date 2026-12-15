import Foundation
import Testing
@testable import BotroomCore

struct ProfileFixture {
  var name = "Planner"
  var formerNames: [String] = []
  var instructions = "Plans the week."
  var model = "gpt-5.5"
  var face = #"{"v":1,"body":"blob","color":"teal","eyes":"pill","eyeScale":1}"#
  var faceCustom = true
  var mine = true
  var sharedWith: [String] = []
  var gone = false
  var revisions: [(Int, String)] = [(4, "name:b"), (9, "name:b"), (7, "responsibility:b"), (3, "model:b"), (12, "name:other")]
  var extraBots = ""

  var reply: HTTPResult {
    let former = formerNames.map { #""\#($0)""# }.joined(separator: ",")
    let sharees = sharedWith.map { #"{"key":"\#($0)","name":"\#($0.capitalized)"}"# }.joined(separator: ",")
    let bot = #"{"id":"b","name":"\#(name)","formerNames":[\#(former)],"instructions":"\#(instructions)","provider":"openai","model":"\#(model)","face":\#(face),"faceCustom":\#(faceCustom),"access":{"mine":\#(mine),"owner":"Sam","sharedWith":[\#(sharees)],"limited":false,"groupOnly":false}}"#
    let bots = ([gone ? nil : bot, extraBots.isEmpty ? nil : extraBots, #"{"id":7}"#].compactMap { $0 }).joined(separator: ",")
    let audit = revisions.map { #"{"id":\#($0.0),"setting":"\#($0.1)","actor":"human","beforeValue":"","afterValue":""}"# }.map { $0 + "," }.joined()
    return Self.ok(#"""
    {"bots":[\#(bots)],"chats":[],"groups":[],"viewer":{"owner":true},"preferenceAudit":[\#(audit){"id":"x"}],
     "people":[{"key":"me","name":"Me","email":null,"you":true},{"key":"sam","name":"Sam","email":"sam@example.com","you":false},{"key":"kit","name":"Kit","you":false}],
     "preferred":{"provider":"openai","id":"gpt-5.5","name":"GPT-5.5"},
     "models":[{"provider":"openai","id":"gpt-5.5","name":"GPT-5.5"},{"provider":"openai","id":"gpt-5.5-mini","name":"GPT-5.5 mini"}],
     "modelSettings":{"jobs":{"new_bot":{"chosen":null,"model":null,"unavailable":false,"elsewhere":null,"revision":0}}}}
    """#)
  }

  static func ok(_ data: String) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":\#(data),"meta":{"requestId":"profile","contractVersion":"1"}}"#.utf8))
  }

  static func error(_ status: Int, _ message: String) -> HTTPResult {
    HTTPResult(status: status, headers: [:], body: Data(#"{"error":{"code":"refused","message":"\#(message)","retryable":false,"requestId":"profile"}}"#.utf8))
  }

  static let unauthorized = HTTPResult(status: 401, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Sign in again."}}"#.utf8))

  static func mention(_ id: String, before: String, editable: Bool = true) -> String {
    #"{"kind":"responsibility","id":"\#(id)","botId":"\#(id)","label":"Notes’ instructions","editable":\#(editable),"before":"\#(before)","after":"","count":1,"lines":[{"before":"Ask Planner","after":"Ask Garden"}]}"#
  }

  static func renamed(_ name: String, former: String, revision: Int, mentions: String = "") -> HTTPResult {
    ok(#"{"changed":true,"auditId":\#(revision),"revision":\#(revision),"bot":{"id":"b","name":"\#(name)","formerNames":["\#(former)"]},"formerName":"\#(former)","mentions":[\#(mentions)]}"#)
  }
}

extension NerdServer {
  func posted(_ index: Int) throws -> Posted {
    let data = try #require(requests[index].httpBody)
    return Posted(fields: try #require(JSONSerialization.jsonObject(with: data) as? [String: any Sendable]))
  }
  var posts: [String] { requests.filter { $0.httpMethod == "POST" }.map { $0.url?.path ?? "" } }
}

struct Posted: Sendable {
  let fields: [String: any Sendable]
  subscript(key: String) -> (any Sendable)? { fields[key] }
  func matches(_ other: NSDictionary) -> Bool { fields as NSDictionary == other }
}

import Foundation

public struct SheetAsk: Equatable, Sendable {
  public struct Change: Equatable, Sendable {
    public let cell: String
    public let after: String
  }

  public enum Run: Equatable, Sendable {
    case fine, uncertain
    case failed(String)
  }

  public let summary: String
  public let route: String
  public let changes: [Change]
  public let more: Int
  public let sheet: String?
  public let run: Run

  public var moreWords: String? { more > 0 ? "And \(more) more \(more == 1 ? "cell" : "cells")." : nil }
  public var link: URL? { sheet.flatMap { URL(string: "https://docs.google.com/spreadsheets/d/\($0)") } }

  init?(payload: [String: Any], jobs: [String: [String: Any]]) {
    guard let jobId = JSON.string(payload["jobId"]), let input = payload["input"] as? [String: Any], JSON.string(input["kind"]) == "connector",
          JSON.string(input["operation"]) != nil, let preview = input["preview"] as? [String: Any],
          let summary = JSON.string(preview["summary"]), JSON.string(preview["done"]) != nil, let route = JSON.string(preview["route"]),
          let more = JSON.count(preview["more"]), let listed = preview["changes"] as? [Any] else { return nil }
    let changes = listed.compactMap { item -> Change? in
      guard let row = item as? [String: Any], let cell = JSON.string(row["cell"]), let after = row["after"] as? String else { return nil }
      return Change(cell: cell, after: after)
    }
    guard changes.count == listed.count else { return nil }
    self.summary = summary
    self.route = route
    self.changes = changes
    self.more = more
    sheet = JSON.string((input["params"] as? [String: Any])?["spreadsheet"])
      .flatMap { $0.range(of: "^[A-Za-z0-9_-]{20,100}$", options: .regularExpression) == nil ? nil : $0 }
    run = jobs[jobId].map(Self.run) ?? .fine
  }

  private static func run(_ job: [String: Any]) -> Run {
    switch JSON.string(job["status"]) {
    case "needs_review": return .uncertain
    case "failed", "cancelled":
      let exitCode = JSON.number((job["result"] as? [String: Any])?["exitCode"])
      if JSON.string(job["workerId"]) != nil, let exitCode, exitCode != 0 {
        return .failed("Google reported a problem, so nothing was written. Your bot has the details.")
      }
      return .failed(JSON.string(job["reason"]) ?? "It didn’t run, so nothing was written.")
    default: return .fine
    }
  }
}

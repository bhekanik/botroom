import Foundation
import Testing
@testable import BotroomCore

@MainActor
@Suite(.enabled(if: ProcessInfo.processInfo.environment["BOTROOM_LIVE_CHAT"] != nil))
struct LiveTranscriptCheck {
  @Test func pagesBackToTheFirstMessageWithoutGapsOrRepeats() async throws {
    let env = ProcessInfo.processInfo.environment
    let address = try BotroomAddress.parse(try #require(env["BOTROOM_LIVE_ORIGIN"]))
    let chat = try #require(env["BOTROOM_LIVE_CHAT"])
    let cookie = try #require(env["BOTROOM_LIVE_COOKIE"])
    let small = PagedClient(limit: 4)
    let paged = ConversationStore(chatId: chat, address: address, cookie: cookie, client: TranscriptClient(http: small))
    await paged.open()
    var pages = 0
    while paged.window?.hasEarlier == true, pages < 50 {
      await paged.loadEarlier()
      pages += 1
    }
    let whole = ConversationStore(chatId: chat, address: address, cookie: cookie)
    await whole.open()
    let pagedIds = try #require(paged.window?.messages.map(\.id))
    #expect(pages > 1)
    #expect(Set(pagedIds).count == pagedIds.count)
    #expect(pagedIds == whole.window?.messages.map(\.id))
    #expect(paged.window?.start == 0)
  }
}

struct PagedClient: HTTPClient {
  let limit: Int
  let base = URLSessionHTTPClient()
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    var request = request
    var parts = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!
    parts.queryItems = parts.queryItems?.map { $0.name == "limit" ? URLQueryItem(name: "limit", value: String(limit)) : $0 }
    request.url = parts.url
    return try await base.send(request)
  }
}

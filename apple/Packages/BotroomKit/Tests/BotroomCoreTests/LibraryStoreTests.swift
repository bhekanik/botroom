import Foundation
import Testing
@testable import BotroomCore

enum LibraryFixture {
  static func file(_ id: String, mine: Bool = true, kind: String = "saved", extra: String = "") -> String {
    #"{"id":"\#(id)","jobId":"saved:1","name":"\#(id).md","bytes":2048,"created":1794528000000,"chatId":"chat-1","kind":"\#(kind)","hash":"x","mine":\#(mine)\#(extra)}"#
  }
  static let link = #"{"id":"l1","jobId":"","name":"Budget","bytes":0,"created":1794528000000,"chatId":"chat-1","kind":"link","url":"https://docs.example.com/1","source":"Google Drive","mine":true,"request":3}"#
  static func list(_ rows: [String]) -> HTTPResult { ProfileFixture.ok(#"{"artifacts":[\#(rows.joined(separator: ","))]}"#) }
  static func page(_ visibility: String = "owner", keep: Bool = false, removed: String? = nil) -> String {
    #"{"id":"0123456789abcdef0123456789abcdef","botId":"b","botName":"Planner","chatId":"chat-1","title":"Weekend","visibility":"\#(visibility)","version":1,"keep":\#(keep),"expiresAt":1794528000000,"created":1,"updated":1794528000000,"link":"https://0123456789abcdef0123456789abcdef.pages.example.com/","scriptsOff":false,"removed":null,"removedReason":\#(removed.map { "\"\($0)\"" } ?? "null"),"fromCall":null}"#
  }
  static func pages(_ rows: [String], network: Bool = true) -> HTTPResult { ProfileFixture.ok(#"{"pages":[\#(rows.joined(separator: ","))],"expiryDays":30,"networkAllowed":\#(network),"pagesHost":null}"#) }
}

private actor PathServer: HTTPClient {
  private var replies: [String: [HTTPResult]]
  private(set) var requests: [URLRequest] = []
  init(_ replies: [String: [HTTPResult]]) { self.replies = replies }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    let path = request.url?.path ?? ""
    guard var held = replies[path], let next = held.first else { throw .unreachable }
    held.removeFirst()
    replies[path] = held
    return next
  }
  var posts: [String] { requests.filter { $0.httpMethod == "POST" }.map { $0.url?.path ?? "" } }
  func body(_ path: String) throws -> Posted? {
    try requests.first { $0.httpMethod == "POST" && $0.url?.path == path }?.httpBody.map {
      Posted(fields: try #require(JSONSerialization.jsonObject(with: $0) as? [String: any Sendable]))
    }
  }
}

@MainActor @Suite struct LibraryStoreTests {
  private let address = try! BotroomAddress.parse("room.example.com")
  private let files = "/api/v1/bots/b/library", pages = "/api/v1/pages", page = "/api/v1/pages/0123456789abcdef0123456789abcdef"
  private final class Desk { var current = true; var ended = false }

  private func store(_ server: PathServer, desk: Desk = Desk()) -> BotLibraryStore {
    BotLibraryStore(botId: "b", address: address, cookie: "fixture", http: server, context: { "ctx" }, isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }

  @Test func rowsFollowTheWebsOwnerRuleAndWords() throws {
    let rows = try #require(LibraryFile.decode(LibraryFixture.list([LibraryFixture.file("a"), LibraryFixture.file("b", mine: false, extra: #","inputEntryId":"9""#),
                                                                   LibraryFixture.file("j", kind: "job"), LibraryFixture.link, #"{"id":"bad","name":"x","chatId":"c","kind":"link","url":"javascript:alert(1)","source":""}"#]).body))
    #expect(rows.map(\.id) == ["a", "b", "j", "l1"])
    #expect(rows.map(\.canRemove) == [true, false, true, true] && rows.map(\.canDeleteRequest) == [false, false, false, true])
    #expect(rows[1].line(place: nil) == "2 KB · Only you")
    #expect(rows[3].line(place: "Planner") == "Google Drive · Planner")
    #expect(rows[0].removeWords(botName: "Planner").hasPrefix("This deletes this saved copy of a.md"))
    #expect(rows[2].removeWords(botName: "Planner").hasPrefix("This hides j.md from Planner’s Library for you."))
    #expect(rows[3].removeWords(botName: "Planner").contains("The file itself stays where it is, in Google Drive."))
    #expect(rows[3].deleteRequestTitle == "Delete all 3 items this request made?" && rows[3].deleteRequestWords(botName: "Planner").contains("Budget and the other 2 items the same request made"))
  }

  @Test func filesGroupByTheWorkspacesDay() throws {
    let zone = try #require(TimeZone(identifier: "Europe/London"))
    let now = Date(timeIntervalSince1970: 1_794_657_600)
    func row(_ id: String, _ hours: Double) -> String { LibraryFixture.file(id).replacingOccurrences(of: "1794528000000", with: String(Int((now.timeIntervalSince1970 - hours * 3600) * 1000))) }
    let rows = try #require(LibraryFile.decode(LibraryFixture.list([row("old", 24 * 9), row("week", 24 * 3), row("new", 0.01)]).body))
    let groups = LibraryFile.grouped(rows, zone: zone, now: now)
    #expect(groups.map(\.label) == ["Today", "This week", "Earlier"] && groups.flatMap { $0.items.map(\.id) } == ["new", "week", "old"])
    #expect(LibraryFile.age(now.addingTimeInterval(-7200), now: now) == "2h" && LibraryFile.size(1_600_000) == "1.5 MB")
  }

  @Test func aLostRemovalIsReadBackAndNeverSentTwice() async throws {
    let server = PathServer([files: [LibraryFixture.list([LibraryFixture.file("a")]), LibraryFixture.list([]), LibraryFixture.list([])], pages: [LibraryFixture.pages([])]])
    let library = store(server)
    await library.refresh()
    let item = try #require(library.items?.first)
    #expect(await library.remove(item) == .done)
    #expect(await server.posts == ["/api/v1/library/a/remove"])
    #expect(try await server.body("/api/v1/library/a/remove")?.matches(["context": "ctx"]) == true)
    #expect(await library.remove(item) == .done)
    #expect(await server.posts.count == 1)
  }

  @Test func aRefusedRemovalKeepsTheFileAndTheReason() async throws {
    let server = PathServer([files: [LibraryFixture.list([LibraryFixture.file("a")]), LibraryFixture.list([LibraryFixture.file("a")])], pages: [LibraryFixture.pages([])],
                             "/api/v1/library/a/remove": [ProfileFixture.error(409, "Account session changed. Refresh before removing a file.")]])
    let library = store(server)
    await library.refresh()
    #expect(await library.remove(try #require(library.items?.first)) == .refused("Account session changed. Refresh before removing a file."))
    #expect(library.items?.count == 1)
  }

  @Test func aPartialDeletionSaysWhatFailedAndALostOneIsNotCalledDone() async throws {
    let path = "/api/v1/library/l1/delete-request"
    let partial = PathServer([files: [LibraryFixture.list([LibraryFixture.link]), LibraryFixture.list([LibraryFixture.link])], pages: [LibraryFixture.pages([])],
                              path: [ProfileFixture.ok(#"{"deleted":1,"failed":2}"#)]])
    let library = store(partial)
    await library.refresh()
    #expect(await library.deleteRequest(try #require(library.items?.first)) == .refused("1 item deleted. 2 failed. Try again when the computer with the Google sign-in is online."))

    let lost = PathServer([files: [LibraryFixture.list([LibraryFixture.link]), LibraryFixture.list([]), LibraryFixture.list([])], pages: [LibraryFixture.pages([])]])
    let other = store(lost)
    await other.refresh()
    #expect(await other.deleteRequest(try #require(other.items?.first)) == .refused(BotLibraryStore.unconfirmedDeletion))
    #expect(await lost.posts.count == 1)
  }

  @Test func pageChangesSendTheSessionAndALostOneIsReadBack() async throws {
    let server = PathServer([files: [LibraryFixture.list([])], pages: [LibraryFixture.pages([LibraryFixture.page()]), LibraryFixture.pages([LibraryFixture.page("household")]), LibraryFixture.pages([LibraryFixture.page("household")])]])
    let library = store(server)
    await library.refresh()
    let held = try #require(library.pages?.shown.first)
    #expect(await library.change(held, .visibility(.household)) == .done)
    #expect(try await server.body("\(page)/visibility")?.matches(["context": "ctx", "visibility": "household"]) == true)
    #expect(library.pages?.shown.first?.visibility == .household && library.pageProblem == nil)
    #expect(await library.change(held, .visibility(.household)) == .done)
    #expect(await server.posts.count == 1)
  }

  @Test func aRefusedPageChangeShowsTheWebsWordsAndADeletedPageLeaves() async throws {
    let server = PathServer([files: [LibraryFixture.list([])], pages: [LibraryFixture.pages([LibraryFixture.page()], network: false), LibraryFixture.pages([LibraryFixture.page()]), LibraryFixture.pages([LibraryFixture.page(removed: "deleted")])],
                             "\(page)/keep": [ProfileFixture.error(403, "Only the person this page belongs to can do this.")], "\(page)/delete": [ProfileFixture.ok(#"{"page":\#(LibraryFixture.page(removed: "deleted"))}"#)]])
    let library = store(server)
    await library.refresh()
    #expect(library.pages?.networkAllowed == false)
    let held = try #require(library.pages?.shown.first)
    #expect(await library.change(held, .keep(true)) == .refused("Only the person this page belongs to can do this."))
    #expect(library.pageProblem == "Couldn’t keep this page. Only the person this page belongs to can do this.")
    #expect(await library.change(held, .delete) == .done)
    #expect(library.pages?.shown.isEmpty == true)
  }

  @Test func filesAndPagesFailApart() async throws {
    let library = store(PathServer([pages: [LibraryFixture.pages([LibraryFixture.page()])]]))
    await library.refresh()
    #expect(library.items == nil && library.filesError != nil && library.pages?.shown.count == 1)
  }

  @Test func signOutEndsTheSession() async throws {
    let desk = Desk()
    let library = store(PathServer([files: [ProfileFixture.unauthorized], pages: [ProfileFixture.unauthorized]]), desk: desk)
    await library.refresh()
    #expect(desk.ended && library.items == nil)
    library.suspend()
    #expect(library.notice == nil && !library.canChangePages)
  }

  @Test func pageLinesFollowTheWeb() throws {
    let zone = try #require(TimeZone(identifier: "UTC"))
    let page = try #require(BotPages.decode(LibraryFixture.pages([LibraryFixture.page("network")]).body)?.pages.first)
    let expires = Date(timeIntervalSince1970: 1_794_528_000)
    #expect(page.line(now: expires.addingTimeInterval(-86_400 * 3), zone: zone) == "This network · Expires in 3 days")
    #expect(page.line(now: expires.addingTimeInterval(-3600), zone: zone) == "This network · Expires tomorrow")
    #expect(page.line(now: expires.addingTimeInterval(1), zone: zone) == "This network · Expires today")
    let expired = try #require(BotPages.decode(LibraryFixture.pages([LibraryFixture.page(removed: "expired")]).body)?.pages.first)
    #expect(expired.line(zone: zone).hasPrefix("Expired ") && expired.shown)
  }

  @Test func deletionSummaryOmitsZeroFailed() throws {
    let one = try #require(LibraryDeletion.decode(ProfileFixture.ok(#"{"deleted":1,"failed":0}"#).body))
    #expect(one.words == "1 item deleted.")
    let many = try #require(LibraryDeletion.decode(ProfileFixture.ok(#"{"deleted":3,"failed":0}"#).body))
    #expect(many.words == "3 items deleted.")
    let partial = try #require(LibraryDeletion.decode(ProfileFixture.ok(#"{"deleted":1,"failed":2}"#).body))
    #expect(partial.words == "1 item deleted. 2 failed.")
  }
}

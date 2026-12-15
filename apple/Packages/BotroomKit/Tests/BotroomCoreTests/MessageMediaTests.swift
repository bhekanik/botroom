import Foundation
import Testing
@testable import BotroomCore

@Suite struct MessageMediaTests {
  @MainActor @Test(arguments: [200, 401])
  func aHeldImageCannotOutliveItsAccount(status: Int) async throws {
    let http = HeldMediaResponse()
    let account = MediaAccountState()
    let address = try BotroomAddress.parse("media-account.example.com")
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let profile = ConnectionProfile(address: address, account: Account(id: "media", name: "Media fixture", email: "media@example.com"))
    let room = RoomStore(profile: profile, cookie: "synthetic", cache: RosterCache(base: directory), isCurrent: { account.current },
                         commands: CommandClient(http: http), storageBase: directory, onSignedOut: { account.signedOut = true })
    let source = MessageImageSource(raw: "https://images.example.com/photo.png", signatures: ["https://images.example.com/photo.png": "s"])
    let read = Task { try await room.readMessageImage(source) }
    for _ in 0..<50 {
      if await http.requested { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(await http.requested)
    room.endSession()
    account.current = false
    await http.finish(status: status)
    do { _ = try await read.value; Issue.record("An old account must not publish image bytes.") }
    catch { #expect(error as? MessageMediaFailure == .unavailable) }
    #expect(!account.signedOut)
  }

  @Test func signaturesAuthorizeOnlyTheProxyRequest() async throws {
    let http = MediaRequestProbe()
    let client = MessageMediaClient(http: http)
    let address = try BotroomAddress.parse("room.example.com")
    let source = MessageImageSource(raw: "https://images.example.com/photo.png#view", signatures: ["https://images.example.com/photo.png": "a+b&c"])
    let data = try await client.image(source, address: address, cookie: "private-session")
    #expect(data == Data([1, 2, 3]))
    let request = try #require(await http.requests.first)
    #expect(request.url?.host == "room.example.com")
    #expect(request.url?.path == "/api/v1/media/image")
    #expect(request.url?.absoluteString.contains("%2B") == true)
    let query = URLComponents(url: try #require(request.url), resolvingAgainstBaseURL: false)?.queryItems
    #expect(query?.first(where: { $0.name == "s" })?.value == "a+b&c")
    #expect(request.value(forHTTPHeaderField: "Cookie") == "__Secure-botroom.session_token=private-session")
  }

  @Test(arguments: ["https://images.example.com/photo.png", "data:image/png;base64,AA", "file:///tmp/picture.png", "https://user:secret@images.example.com/photo.png"])
  func unsignedOrUnsafeImagesNeverIssueRequests(raw: String) async throws {
    let http = MediaRequestProbe()
    let address = try BotroomAddress.parse("room.example.com")
    do {
      _ = try await MessageMediaClient(http: http).image(MessageImageSource(raw: raw, signatures: [:]), address: address, cookie: "private-session")
      Issue.record("An unsigned image must not load.")
    } catch { #expect(error == .unavailable) }
    #expect(await http.requests.isEmpty)
  }

  @Test(arguments: [302, 401, 500])
  func nonImageResponsesCannotBecomeImages(status: Int) async throws {
    let http = MediaRequestProbe(status: status)
    let address = try BotroomAddress.parse("room.example.com")
    do {
      _ = try await MessageMediaClient(http: http).image(MessageImageSource(raw: "https://images.example.com/photo.png", signatures: ["https://images.example.com/photo.png": "s"]), address: address, cookie: "private-session")
      Issue.record("The request must fail.")
    } catch { #expect(error == (status == 401 ? .signedOut : .unavailable)) }
  }

  @Test func documentResponsesDoNotRenderAsImages() async throws {
    let http = MediaRequestProbe(type: "image/svg+xml")
    let address = try BotroomAddress.parse("room.example.com")
    do {
      _ = try await MessageMediaClient(http: http).image(MessageImageSource(raw: "https://images.example.com/photo.png", signatures: ["https://images.example.com/photo.png": "s"]), address: address, cookie: "private-session")
      Issue.record("SVG is a document, not a reply image.")
    } catch { #expect(error == .unavailable) }
  }
}

@MainActor private final class MediaAccountState {
  var current = true
  var signedOut = false
}

private actor HeldMediaResponse: HTTPClient {
  var requested = false
  private var continuation: CheckedContinuation<HTTPResult, Never>?
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requested = true
    return await withCheckedContinuation { continuation = $0 }
  }
  func finish(status: Int) {
    continuation?.resume(returning: HTTPResult(status: status, headers: ["Content-Type": "image/png"], body: Data([1, 2, 3])))
    continuation = nil
  }
}

private actor MediaRequestProbe: HTTPClient {
  var requests: [URLRequest] = []
  let status: Int
  let type: String
  init(status: Int = 200, type: String = "image/png") { self.status = status; self.type = type }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    return HTTPResult(status: status, headers: ["Content-Type": type], body: Data([1, 2, 3]))
  }
}
